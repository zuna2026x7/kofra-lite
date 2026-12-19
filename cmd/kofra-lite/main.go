package main

import (
	"log"
	"net/http"
	"runtime/debug"

	kofralite "github.com/zuna2026x7/kofra-lite"
	"github.com/zuna2026x7/kofra-lite/internal/server"
)

func main() {
	// Memory efficiency on a NAS matters more than GC throughput here.
	debug.SetGCPercent(50)
	cfg := server.ConfigFromEnv()
	srv, err := server.New(cfg, kofralite.WebFS)
	if err != nil {
		log.Fatalf("kofra-lite: %v", err)
	}
	defer srv.Close()
	log.Printf("kofra-lite listening on %s (data: %s, database: %s)", cfg.Addr(), cfg.DataDir, cfg.DatabasePath)
	if srv.SetupRequired() {
		log.Printf("not set up yet: open /setup?token=<redacted> (token from KOFRA_SETUP_TOKEN or generated; see setup-link.txt in the data folder)")
	}
	if err := http.ListenAndServe(cfg.Addr(), srv.Handler()); err != nil {
		log.Fatalf("kofra-lite: %v", err)
	}
}
