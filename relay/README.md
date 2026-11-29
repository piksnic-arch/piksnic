# piksnic camera relay

Cameras upload over FTP/FTPS to this small server; it forwards every JPEG to piksnic (`/api/live/relay/*`)
with that camera's own login, finds faces with the same code as the dashboard (hidden Chromium), skips
duplicates and retries until stored. Cloudflare Workers cannot accept FTP, so this must run on an always-on
machine with a public IP (1 vCPU / 2 GB is enough).

## Install (Ubuntu)
```
git clone … && cd studio-app/relay
npm ci && npx playwright install --with-deps chromium
sudo certbot certonly --standalone -d ftp.piksnic.com     # for FTPS
```
Open ports 21 and 30000–30100 (passive data). Run as a service with these settings:

| Setting | Example | Meaning |
|---|---|---|
| `PIKSNIC_URL` | `https://www.piksnic.com` | the site |
| `FTP_PORT` | `21` | control port (binding below 1024 needs `CAP_NET_BIND_SERVICE`) |
| `PASV_URL` | public IP of the server | sent to cameras for data connections |
| `PASV_MIN` / `PASV_MAX` | `30000` / `30100` | passive port range |
| `TLS_CERT` / `TLS_KEY` | Let's Encrypt `fullchain.pem` / `privkey.pem` | enables FTPS (explicit TLS) |
| `FTPS_IMPLICIT_PORT` | `990` (optional) | implicit FTPS for older cameras |
| `REQUIRE_TLS` | `0` | `1` refuses plain FTP |
| `SPOOL_DIR` | `/var/lib/piksnic-relay` | photos waiting to be sent; camera logins in `.logins.json` (0600) |
| `HEALTH_PORT` | `8799` | `GET /` on 127.0.0.1 returns queue counts |

Then set `LIVE_FTP_HOST=ftp.piksnic.com` (and `LIVE_FTP_PORT` if not 21, `LIVE_FTPS=0` without a certificate)
in the site's Environment so the dashboard shows the server to photographers.

Test: `BASE=<local app> node tests/live-upload.mjs` (starts its own relay on port 2121).
