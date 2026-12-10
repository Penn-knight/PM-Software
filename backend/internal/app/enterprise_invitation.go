package app

import (
	"net"
	"net/http"
	"project-management-system/backend/internal/auth"
	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

func (app *App) enterpriseInvitations(w http.ResponseWriter, r *http.Request) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	if !domain.IsCompanyAdmin(user.CompanyRole) {
		writeError(w, 403, "forbidden")
		return
	}
	if r.Method != "POST" {
		writeError(w, 405, "method not allowed")
		return
	}
	token, err := app.tokens.SignInvitation(auth.Claims{UserID: user.ID, Username: user.Username})
	if err != nil {
		writeError(w, 500, "无法生成邀请")
		return
	}
	writeJSON(w, 200, map[string]any{"token": token, "expires_in_days": 7, "lan_hosts": invitationLANHosts()})
}

// Only authenticated administrators receive these address candidates. Keep the
// browser's scheme and port: they may differ from the backend behind a proxy.
func invitationLANHosts() []string {
	hosts := []string{}
	interfaces, err := net.Interfaces()
	if err != nil {
		return hosts
	}
	seen := map[string]bool{}
	for _, iface := range interfaces {
		if iface.Flags&net.FlagUp == 0 || iface.Flags&net.FlagLoopback != 0 {
			continue
		}
		addresses, err := iface.Addrs()
		if err != nil {
			continue
		}
		for _, address := range addresses {
			ip, _, err := net.ParseCIDR(address.String())
			if err != nil || ip.To4() == nil || !ip.IsPrivate() {
				continue
			}
			host := ip.String()
			if !seen[host] {
				hosts = append(hosts, host)
				seen[host] = true
			}
		}
	}
	return hosts
}
func (app *App) enterpriseRegister(w http.ResponseWriter, r *http.Request) {
	if r.Method != "POST" {
		writeError(w, 405, "method not allowed")
		return
	}
	var input struct {
		Token string `json:"token"`
		store.CreateUserInput
	}
	if decodeJSON(r, &input) != nil {
		writeError(w, 400, "invalid json")
		return
	}
	claims, err := app.tokens.VerifyInvitation(input.Token)
	if err != nil {
		writeError(w, 400, "邀请链接无效或已过期")
		return
	}
	inviter, ok := app.store.UserByID(claims.UserID)
	if !ok || inviter.Status != "active" || !domain.IsCompanyAdmin(inviter.CompanyRole) {
		writeError(w, 403, "邀请已失效")
		return
	}
	input.CompanyRole = domain.CompanyRoleMember
	user, err := app.store.CreateUser(input.CreateUserInput)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, 201, map[string]any{"user": user})
}
