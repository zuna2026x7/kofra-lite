// Kofra telemetry SDK for C++17. One header. Uses libcurl to send (define KOFRA_NO_CURL to bring your own transport).
//
//   #include "kofra_telemetry.hpp"
//   kofra::init("https://apps.example.com", "kti_...", "1.4.0");
//   kofra::track("export.completed", {{"rows", 1200}, {"format", "csv"}});
//
// Sends a session on init, your events, and an uncaught exception (std::terminate) as a crash. Events go out from a
// background thread every few seconds and when the program exits.
#pragma once
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <csignal>
#include <cstdio>
#include <cstdlib>
#include <ctime>
#include <exception>
#include <fstream>
#include <functional>
#include <initializer_list>
#include <mutex>
#include <random>
#include <sstream>
#include <string>
#include <thread>
#include <typeinfo>
#include <utility>
#if defined(__GNUC__) || defined(__clang__)
#include <cxxabi.h>
#endif
#include <vector>
#ifndef KOFRA_NO_CURL
#include <curl/curl.h>
#endif
#if defined(_WIN32)
#include <direct.h>
#else
#include <sys/stat.h>
#endif

namespace kofra {

/// A property value: text, number or true/false.
struct Value {
  std::string json;
  Value(const char* s) : json(quote(s)) {}
  Value(const std::string& s) : json(quote(s)) {}
  Value(bool b) : json(b ? "true" : "false") {}
  Value(int n) : json(std::to_string(n)) {}
  Value(long n) : json(std::to_string(n)) {}
  Value(long long n) : json(std::to_string(n)) {}
  Value(unsigned n) : json(std::to_string(n)) {}
  Value(double d) { std::ostringstream o; o << d; json = o.str(); }
  static std::string quote(const std::string& s) {
    std::string out = "\"";
    for (unsigned char c : s) {
      switch (c) {
        case '"': out += "\\\""; break;
        case '\\': out += "\\\\"; break;
        case '\n': out += "\\n"; break;
        case '\r': out += "\\r"; break;
        case '\t': out += "\\t"; break;
        default:
          if (c < 0x20) { char b[8]; std::snprintf(b, sizeof b, "\\u%04x", c); out += b; }
          else out += static_cast<char>(c);
      }
    }
    return out + "\"";
  }
};
using Props = std::initializer_list<std::pair<const char*, Value>>;

/// Sends one JSON body. Return true when the store accepted it. Replace with set_transport() to use your own HTTP stack.
using Transport = std::function<bool(const std::string& url, const std::string& key, const std::string& body)>;

namespace detail {

struct State {
  std::mutex m;
  std::condition_variable cv;
  std::vector<std::string> queue;  // each item is one JSON event
  std::string server, key, version, device, session;
  Transport transport;
  std::thread worker;
  bool running = false, stop = false;
  double interval = 5.0;
  std::terminate_handler previous_terminate = nullptr;
};
inline State& s() { static State st; return st; }

inline std::string random_uuid() {
  std::random_device rd;
  std::mt19937_64 g(((uint64_t)rd() << 32) ^ rd() ^ (uint64_t)std::chrono::steady_clock::now().time_since_epoch().count());
  uint64_t a = g(), b = g();
  a = (a & 0xffffffffffff0fffULL) | 0x4000ULL;
  b = (b & 0x3fffffffffffffffULL) | 0x8000000000000000ULL;
  char out[40];
  std::snprintf(out, sizeof out, "%08x-%04x-%04x-%04x-%012llx", (unsigned)(a >> 32), (unsigned)((a >> 16) & 0xffff), (unsigned)(a & 0xffff),
                (unsigned)(b >> 48), (unsigned long long)(b & 0xffffffffffffULL));
  return out;
}

inline std::string home() {
  const char* h = std::getenv("HOME");
  if (!h) h = std::getenv("USERPROFILE");
  return h ? h : "";
}

/// A random ID kept in ~/.kofra/device-id, shared by every Kofra-reporting app on the machine.
inline std::string device_id() {
  std::string dir = home() + "/.kofra", path = dir + "/device-id";
  { std::ifstream in(path); std::string v; if (in && std::getline(in, v) && v.size() >= 16) return v; }
  std::string v = random_uuid();
#if defined(_WIN32)
  _mkdir(dir.c_str());
#else
  mkdir(dir.c_str(), 0700);
#endif
  std::ofstream(path) << v;
  return v;
}

inline const char* os_name() {
#if defined(_WIN32)
  return "windows";
#elif defined(__APPLE__)
  return "macos";
#elif defined(__linux__)
  return "linux";
#else
  return "unknown";
#endif
}
inline const char* arch_name() {
#if defined(__x86_64__) || defined(_M_X64)
  return "x64";
#elif defined(__aarch64__) || defined(_M_ARM64)
  return "arm64";
#elif defined(__i386__) || defined(_M_IX86)
  return "x86";
#elif defined(__arm__)
  return "armv7";
#else
  return "any";
#endif
}

inline std::string now_iso() {
  std::time_t t = std::time(nullptr);
  std::tm tm{};
#if defined(_WIN32)
  gmtime_s(&tm, &t);
#else
  gmtime_r(&t, &tm);
#endif
  char b[32];
  std::strftime(b, sizeof b, "%Y-%m-%dT%H:%M:%SZ", &tm);
  return b;
}

inline std::string build(const char* type, const std::string& name, const std::string& message, const std::string& stack, const std::string& props) {
  auto& st = s();
  std::string e = std::string("{\"type\":") + Value::quote(type);
  if (!name.empty()) e += ",\"name\":" + Value::quote(name.substr(0, 200));
  if (!message.empty()) e += ",\"message\":" + Value::quote(message.substr(0, 4000));
  if (!stack.empty()) e += ",\"stack\":" + Value::quote(stack.substr(0, 16000));
  e += ",\"version\":" + Value::quote(st.version) + ",\"os\":\"" + os_name() + "\",\"arch\":\"" + arch_name() + "\"";
  e += ",\"deviceId\":" + Value::quote(st.device) + ",\"sessionId\":" + Value::quote(st.session) + ",\"timestamp\":\"" + now_iso() + "\"";
  if (!props.empty()) e += ",\"props\":" + props;
  return e + "}";
}

inline std::string props_json(Props p) {
  if (p.size() == 0) return "";
  std::string out = "{";
  bool first = true;
  for (const auto& kv : p) { if (!first) out += ","; first = false; out += Value::quote(kv.first) + ":" + kv.second.json; }
  return out + "}";
}

#ifndef KOFRA_NO_CURL
inline size_t sink(char*, size_t size, size_t n, void*) { return size * n; }
inline bool curl_send(const std::string& url, const std::string& key, const std::string& body) {
  static std::once_flag once;
  std::call_once(once, [] { curl_global_init(CURL_GLOBAL_DEFAULT); });
  CURL* c = curl_easy_init();
  if (!c) return false;
  curl_slist* h = curl_slist_append(nullptr, "content-type: application/json");
  h = curl_slist_append(h, ("x-kofra-key: " + key).c_str());
  curl_easy_setopt(c, CURLOPT_URL, url.c_str());
  curl_easy_setopt(c, CURLOPT_HTTPHEADER, h);
  curl_easy_setopt(c, CURLOPT_POSTFIELDS, body.c_str());
  curl_easy_setopt(c, CURLOPT_POSTFIELDSIZE, (long)body.size());
  curl_easy_setopt(c, CURLOPT_TIMEOUT, 10L);
  curl_easy_setopt(c, CURLOPT_NOSIGNAL, 1L);
  curl_easy_setopt(c, CURLOPT_WRITEFUNCTION, sink);
  CURLcode rc = curl_easy_perform(c);
  long code = 0;
  curl_easy_getinfo(c, CURLINFO_RESPONSE_CODE, &code);
  curl_slist_free_all(h);
  curl_easy_cleanup(c);
  return rc == CURLE_OK && code >= 200 && code < 300;
}
#endif

inline void flush_now() {
  auto& st = s();
  std::vector<std::string> batch;
  std::string url, key;
  Transport send;
  {
    std::lock_guard<std::mutex> l(st.m);
    if (st.queue.empty() || st.server.empty()) return;
    size_t n = st.queue.size() < 100 ? st.queue.size() : 100;
    batch.assign(st.queue.begin(), st.queue.begin() + n);
    st.queue.erase(st.queue.begin(), st.queue.begin() + n);
    url = st.server;
    while (!url.empty() && url.back() == '/') url.pop_back();
    url += "/ingest/v1/events";
    key = st.key;
    send = st.transport;
  }
  std::string body = "{\"events\":[";
  for (size_t i = 0; i < batch.size(); i++) body += (i ? "," : "") + batch[i];
  body += "]}";
  bool ok = false;
  try { ok = send && send(url, key, body); } catch (...) {}
  if (!ok) {  // keep the app running if the store is unreachable; try again next time
    std::lock_guard<std::mutex> l(st.m);
    if (st.queue.size() < 500) st.queue.insert(st.queue.begin(), batch.begin(), batch.end());
  }
}

inline void push(std::string event, bool urgent = false) {
  auto& st = s();
  size_t size;
  { std::lock_guard<std::mutex> l(st.m); if (st.server.empty()) return; st.queue.push_back(std::move(event)); size = st.queue.size(); }
  if (urgent) flush_now();
  else if (size >= 50) st.cv.notify_one();
}

/// A readable type name: std::runtime_error rather than St13runtime_error.
inline std::string type_name(const std::type_info& t) {
#if defined(__GNUC__) || defined(__clang__)
  int status = 0;
  char* d = abi::__cxa_demangle(t.name(), nullptr, nullptr, &status);
  std::string out = status == 0 && d ? d : t.name();
  std::free(d);
  return out;
#else
  return t.name();  // MSVC already gives "class std::runtime_error"
#endif
}

inline std::string describe_current() {
  try { std::rethrow_exception(std::current_exception()); }
  catch (const std::exception& e) { return type_name(typeid(e)) + "\n" + e.what(); }
  catch (...) { return "unknown\nnon-standard exception"; }
}

inline void on_terminate() {
  auto& st = s();
  if (std::current_exception()) {
    std::string d = describe_current();
    auto nl = d.find('\n');
    push(build("crash", d.substr(0, nl), d.substr(nl + 1), "", ""), true);
  } else {
    push(build("crash", "terminate", "std::terminate called", "", ""), true);
  }
  if (st.previous_terminate) st.previous_terminate();
  std::abort();
}

inline void on_signal(int sig) {
  // Best effort: this isn't async-signal-safe, but the process is already going down.
  push(build("crash", "signal", std::string("Fatal signal ") + std::to_string(sig), "", ""), true);
  std::signal(sig, SIG_DFL);
  std::raise(sig);
}

}  // namespace detail

/// Flushes what is waiting and stops the background thread. Called automatically at exit.
inline void shutdown() {
  auto& st = detail::s();
  {
    std::lock_guard<std::mutex> l(st.m);
    if (!st.running) return;
    st.stop = true;
  }
  st.cv.notify_all();
  if (st.worker.joinable()) st.worker.join();
  detail::flush_now();
  std::lock_guard<std::mutex> l(st.m);
  st.running = false;
}

/// Sends queued events now. Safe to call yourself.
inline void flush() { detail::flush_now(); }

/// Replaces the HTTP sender (defaults to libcurl).
inline void set_transport(Transport t) { std::lock_guard<std::mutex> l(detail::s().m); detail::s().transport = std::move(t); }

/// Starts reporting for this process. Reports uncaught exceptions as crashes unless auto_capture is false.
inline void init(const std::string& server, const std::string& key, const std::string& version, bool auto_capture = true, double flush_interval_seconds = 5.0) {
  auto& st = detail::s();
  {
    std::lock_guard<std::mutex> l(st.m);
    if (st.running) return;
    st.server = server; st.key = key; st.version = version; st.interval = flush_interval_seconds;
    st.device = detail::device_id();
    st.session = detail::random_uuid();
    st.stop = false;
    st.running = true;
#ifndef KOFRA_NO_CURL
    if (!st.transport) st.transport = detail::curl_send;
#endif
  }
  detail::push(detail::build("session", "", "", "", ""));
  st.worker = std::thread([] {
    auto& s = detail::s();
    std::unique_lock<std::mutex> l(s.m);
    while (!s.stop) {
      s.cv.wait_for(l, std::chrono::duration<double>(s.interval));
      if (s.stop) break;
      l.unlock();
      detail::flush_now();
      l.lock();
    }
  });
  static const bool registered = (std::atexit([] { shutdown(); }), true);
  (void)registered;
  if (auto_capture) st.previous_terminate = std::set_terminate(detail::on_terminate);
}

/// Opt in to reporting SIGSEGV, SIGABRT, SIGFPE and SIGILL as crashes. Best effort.
inline void install_signal_handlers() {
  for (int sig : {SIGSEGV, SIGABRT, SIGFPE, SIGILL}) std::signal(sig, detail::on_signal);
}

/// Counts something people do: kofra::track("report.exported", {{"rows", 12}});
inline void track(const std::string& name, Props props = {}) { detail::push(detail::build("event", name, "", "", detail::props_json(props))); }

/// Reports a handled exception. fatal=true reports it as a crash. C++ has no portable stack trace, so pass one if you have it.
inline void capture_exception(const std::exception& e, bool fatal = false, Props props = {}, const std::string& stack = "") {
  detail::push(detail::build(fatal ? "crash" : "error", detail::type_name(typeid(e)), e.what(), stack, detail::props_json(props)), fatal);
}

/// Reports an error that isn't an exception: kofra::capture_message("SerialError", "port 7 not responding");
inline void capture_message(const std::string& name, const std::string& message, Props props = {}) {
  detail::push(detail::build("error", name, message, "", detail::props_json(props)));
}

}  // namespace kofra
