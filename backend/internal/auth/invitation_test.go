package auth

import "testing"

func TestInvitationCannotAuthenticate(t *testing.T) {
	s := NewTokenService("test")
	token, e := s.SignInvitation(Claims{UserID: 1, Username: "admin"})
	if e != nil {
		t.Fatal(e)
	}
	if _, e = s.Verify(token); e == nil {
		t.Fatal("invitation accepted as login")
	}
	if _, e = s.VerifyInvitation(token); e != nil {
		t.Fatal(e)
	}
	if _, e = s.VerifyInvitation(token + "x"); e == nil {
		t.Fatal("tampered invitation accepted")
	}
}
