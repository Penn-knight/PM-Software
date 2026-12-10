package auth_test

import (
	"testing"
	"time"

	"project-management-system/backend/internal/auth"
)

func TestTokenRoundTrip(t *testing.T) {
	service := auth.NewTokenService("local-secret")

	token, err := service.Sign(auth.Claims{UserID: 42, Username: "alice", CompanyRole: "admin"})
	if err != nil {
		t.Fatalf("Sign() error = %v", err)
	}

	claims, err := service.Verify(token)
	if err != nil {
		t.Fatalf("Verify() error = %v", err)
	}

	if claims.UserID != 42 {
		t.Fatalf("UserID = %d, want 42", claims.UserID)
	}
	if claims.Username != "alice" {
		t.Fatalf("Username = %q, want alice", claims.Username)
	}
	if claims.CompanyRole != "admin" {
		t.Fatalf("CompanyRole = %q, want admin", claims.CompanyRole)
	}
	if claims.ExpiresAt <= time.Now().Unix() {
		t.Fatalf("ExpiresAt = %d, want future unix timestamp", claims.ExpiresAt)
	}
}

func TestTokenRejectsTampering(t *testing.T) {
	service := auth.NewTokenService("local-secret")

	token, err := service.Sign(auth.Claims{UserID: 7, Username: "bob", CompanyRole: "member"})
	if err != nil {
		t.Fatalf("Sign() error = %v", err)
	}

	if _, err := service.Verify(token + "tampered"); err == nil {
		t.Fatal("Verify() error = nil, want tampering rejection")
	}
}

func TestTokenRejectsExpiredClaims(t *testing.T) {
	service := auth.NewTokenService("local-secret")

	token, err := service.Sign(auth.Claims{
		UserID:      7,
		Username:    "bob",
		CompanyRole: "member",
		ExpiresAt:   time.Now().Add(-time.Minute).Unix(),
	})
	if err != nil {
		t.Fatalf("Sign() error = %v", err)
	}

	if _, err := service.Verify(token); err == nil {
		t.Fatal("Verify() error = nil, want expired token rejection")
	}
}

func TestSessionExtensionWindow(t *testing.T) {
	now := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	expiry := now.Add(24 * time.Hour)
	const extension = 30 * time.Minute
	session := auth.Claims{SessionID: "session", ExpiresAt: expiry.Unix()}
	if got := session.WithActivity(expiry.Add(-extension - time.Second)); got != session {
		t.Fatal("early activity extended the session")
	}
	want := session
	want.ExpiresAt = expiry.Add(extension).Unix()
	if got := session.WithActivity(expiry.Add(-extension)); got != want {
		t.Fatal("activity at the start of the final 30 minutes must extend the existing deadline")
	}
	late := expiry.Add(-time.Minute)
	renewed := session.WithActivity(late)
	if renewed != want || renewed.WithActivity(late) != want || session.WithActivity(late.Add(time.Second)) != want {
		t.Fatal("duplicate or concurrent activity must extend the original deadline only once")
	}
	if next := renewed.WithActivity(late.Add(extension)); next.ExpiresAt != expiry.Add(2*extension).Unix() {
		t.Fatal("activity during a later renewal window must extend the session again")
	}
	if got := session.WithActivity(expiry); got != session {
		t.Fatal("the expiration instant is outside the renewal window")
	}
}

func TestLegacySessionMigration(t *testing.T) {
	login := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	idleDeadline := login.Add(30 * time.Minute)
	session := auth.Claims{
		SessionID: "old-session", ExpiresAt: idleDeadline.Unix(), AbsoluteExpiry: login.Add(8 * time.Hour).Unix(),
	}
	if got := session.WithActivity(idleDeadline); got != session {
		t.Fatal("an expired old session must not be migrated")
	}
	migrated := session.WithActivity(idleDeadline.Add(-time.Second))
	if migrated.SessionID != session.SessionID || migrated.AbsoluteExpiry != 0 || migrated.ExpiresAt != login.Add(24*time.Hour).Unix() {
		t.Fatal("migration must keep the original login time and identity")
	}
}
