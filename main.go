package main

import (
	"embed"
	"fmt"
	"io/fs"
	"log"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"time"

	"financial-dashboard/api"
	"financial-dashboard/store"
)

//go:embed frontend/dist/*
var embeddedFrontend embed.FS

func openApp(url string) {
	switch runtime.GOOS {
	case "windows":
		// Launches Edge in standalone frameless app mode (looks like a native desktop app)
		if err := exec.Command("cmd", "/c", "start", "msedge", "--app="+url).Start(); err == nil {
			return
		}
		// Fallback to default browser
		_ = exec.Command("rundll32", "url.dll,FileProtocolHandler", url).Start()
	case "darwin":
		_ = exec.Command("open", url).Start()
	default:
		_ = exec.Command("xdg-open", url).Start()
	}
}

func main() {
	port := envOr("FINDASH_PORT", "8080")
	dataPath := envOr("FINDASH_DATA", filepath.Join(".", "data.json"))

	if err := store.EnsureFile(dataPath); err != nil {
		log.Fatalf("unable to initialize data file: %v", err)
	}

	staticFS, err := fs.Sub(embeddedFrontend, "frontend/dist")
	if err != nil {
		log.Fatalf("unable to load embedded frontend: %v", err)
	}

	mux := http.NewServeMux()
	api.Register(mux, api.NewHandler(dataPath), staticFS)

	addr := ":" + port
	url := "http://localhost" + addr

	fmt.Println("==================================================")
	fmt.Println("       Wealth Plan & Financial Dashboard          ")
	fmt.Println("==================================================")
	fmt.Printf(" App running at: %s\n", url)
	fmt.Println(" Data file:      " + dataPath)
	fmt.Println(" (Close this window when done to quit the app)   ")
	fmt.Println("==================================================")

	// Automatically open the app window on launch
	go func() {
		time.Sleep(350 * time.Millisecond)
		openApp(url)
	}()

	if err := http.ListenAndServe(addr, withCORS(mux)); err != nil {
		log.Fatal(err)
	}
}

func envOr(key, fallback string) string {
	value := os.Getenv(key)
	if value == "" {
		return fallback
	}
	return value
}

func withCORS(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}
