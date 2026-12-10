package main

import (
	"log"
	"os"

	"project-management-system/backend/internal/database"
)

func main() {
	dsn := os.Getenv("DATABASE_DSN")
	if dsn == "" {
		log.Fatal("DATABASE_DSN is required")
	}
	if err := database.ApplyMySQLMigrations(dsn, database.MigrationPath()); err != nil {
		log.Fatal(err)
	}
	log.Println("mysql migrations applied")
}
