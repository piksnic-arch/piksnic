// piksnic Camera: a tiny FTP server for the photographer's laptop.
//
// The camera sends each photo over Wi-Fi (its built-in FTP transfer) to this app on a laptop on the same network
// (venue Wi-Fi, or the laptop's or phone's hotspot). The app keeps every photo on disk until piksnic has it, makes
// the display copy (2048 px) and preview (520 px), and sends both with the untouched original to
// /api/live/relay/upload using that camera's own login from the project's Live tab. Faces are found afterwards by
// the dashboard (photos are marked faces_failed=1, like the cloud relay does when its face scanner is not ready).
//
// No settings: double-click, then type the address it shows into the camera. Build: see camera-app/build.sh.
package main

import (
	"bytes"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"image"
	"image/jpeg"
	"io"
	"io/fs"
	"log"
	"math/big"
	"mime/multipart"
	"net"
	"net/http"
	"net/textproto"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	ftpserver "github.com/fclairamb/ftpserverlib"
	"github.com/spf13/afero"
	"golang.org/x/image/draw"
)

var version = "1.0.0"

var (
	siteURL  = flag.String("site", "https://www.piksnic.com", "piksnic address")
	portFlag = flag.Int("port", 0, "FTP port (default: 21, or 2121 if 21 is taken)")
	dataDir  = flag.String("dir", "", "where photos wait until piksnic has them (default: Pictures/piksnic Camera)")
	pasvMin  = flag.Int("pasv-min", 30000, "first passive data port")
	pasvMax  = flag.Int("pasv-max", 30100, "last passive data port")
	noPause  = flag.Bool("no-pause", false, "do not wait for Enter on a startup error")
)

const originalMax = 35 << 20
const fullMax = 1_800_000

var userRe = regexp.MustCompile(`^pk[a-z0-9]{8}$`)
var client = &http.Client{Timeout: 120 * time.Second}

// ---------- camera logins (checked with piksnic, remembered so queued photos still go out after a restart) ----------
type creds struct {
	mu sync.Mutex
	m  map[string]string
	f  string
}

func (c *creds) set(u, p string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.m[u] == p {
		return
	}
	c.m[u] = p
	b, _ := json.Marshal(c.m)
	_ = os.WriteFile(c.f, b, 0o600)
}
func (c *creds) get(u string) string { c.mu.Lock(); defer c.mu.Unlock(); return c.m[u] }

var logins *creds
var spool string

func basic(u, p string) string { return "Basic " + base64.StdEncoding.EncodeToString([]byte(u+":"+p)) }

func apiPost(user, pass, path, ctype string, body io.Reader) (*http.Response, error) {
	req, err := http.NewRequest("POST", strings.TrimRight(*siteURL, "/")+"/api/live/relay/"+path, body)
	if err != nil {
		return nil, err
	}
	req.Header.Set("authorization", basic(user, pass))
	req.Header.Set("user-agent", "piksnic-camera/"+version)
	if ctype != "" {
		req.Header.Set("content-type", ctype)
	}
	return client.Do(req)
}

func errText(r *http.Response) string {
	var e struct{ Error string }
	b, _ := io.ReadAll(io.LimitReader(r.Body, 4096))
	if json.Unmarshal(b, &e) == nil && e.Error != "" {
		return e.Error
	}
	return fmt.Sprintf("HTTP %d", r.StatusCode)
}

// ---------- FTP ----------
type mainDriver struct {
	port    int
	tlsConf *tls.Config
	mu      sync.Mutex
	misses  map[string][]time.Time
}

func (d *mainDriver) GetSettings() (*ftpserver.Settings, error) {
	return &ftpserver.Settings{
		ListenAddr:               fmt.Sprintf("0.0.0.0:%d", d.port),
		Banner:                   "piksnic camera upload",
		PassiveTransferPortRange: &ftpserver.PortRange{Start: *pasvMin, End: *pasvMax},
		IdleTimeout:              600,
		ConnectionTimeout:        30,
		TLSRequired:              ftpserver.ClearOrEncrypted,
		DisableMLSD:              false,
		DisableSite:              true,
	}, nil
}
func (d *mainDriver) ClientConnected(cc ftpserver.ClientContext) (string, error) {
	return "piksnic camera upload ready", nil
}
func (d *mainDriver) ClientDisconnected(cc ftpserver.ClientContext) {}
func (d *mainDriver) GetTLSConfig() (*tls.Config, error)               { return d.tlsConf, nil }

func (d *mainDriver) blocked(ip string) bool {
	d.mu.Lock()
	defer d.mu.Unlock()
	n := 0
	for _, t := range d.misses[ip] {
		if time.Since(t) < 15*time.Minute {
			n++
		}
	}
	return n >= 10
}
func (d *mainDriver) miss(ip string) {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.misses[ip] = append(d.misses[ip], time.Now())
}

func (d *mainDriver) AuthUser(cc ftpserver.ClientContext, user, pass string) (ftpserver.ClientDriver, error) {
	ip, _, _ := net.SplitHostPort(cc.RemoteAddr().String())
	user = strings.ToLower(strings.TrimSpace(user))
	if d.blocked(ip) {
		return nil, errors.New("too many wrong logins, wait 15 minutes")
	}
	if !userRe.MatchString(user) {
		d.miss(ip)
		say("Camera %s: wrong username %q. Use the camera login from the project's Live tab.", ip, user)
		return nil, errors.New("wrong username or password")
	}
	r, err := apiPost(user, pass, "login", "", nil)
	if err != nil {
		// No internet right now: accept a login we already checked, photos wait on disk.
		if logins.get(user) == pass {
			say("Camera %s connected (%s) - no internet, photos are kept and sent later", ip, user)
			return dirFs(user)
		}
		say("Camera %s: piksnic could not be reached (%v). Check the laptop's internet.", ip, err)
		return nil, errors.New("piksnic could not be reached")
	}
	defer r.Body.Close()
	if r.StatusCode != 200 {
		if r.StatusCode == 401 {
			d.miss(ip)
		}
		msg := errText(r)
		say("Camera %s: login refused - %s", ip, msg)
		return nil, errors.New(msg)
	}
	var info struct{ Project, Source string }
	_ = json.NewDecoder(r.Body).Decode(&info)
	logins.set(user, pass)
	say("Camera connected: %s (%s) -> project %q", info.Source, ip, info.Project)
	return dirFs(user)
}

func dirFs(user string) (ftpserver.ClientDriver, error) {
	root := filepath.Join(spool, user)
	if err := os.MkdirAll(root, 0o755); err != nil {
		return nil, err
	}
	return &cameraFs{afero.NewBasePathFs(afero.NewOsFs(), root)}, nil
}

// cameraFs lets cameras make folders and upload, but never read photos back.
type cameraFs struct{ afero.Fs }

func (c *cameraFs) Open(name string) (afero.File, error) {
	st, err := c.Fs.Stat(name)
	if err == nil && !st.IsDir() {
		return nil, fs.ErrPermission
	}
	return c.Fs.Open(name)
}
func (c *cameraFs) OpenFile(name string, flag int, perm os.FileMode) (afero.File, error) {
	if flag&(os.O_WRONLY|os.O_RDWR) == 0 {
		return c.Open(name)
	}
	if strings.HasPrefix(filepath.Base(name), ".") {
		return nil, fs.ErrPermission
	}
	f, err := c.Fs.OpenFile(name, flag, perm)
	if err != nil {
		return nil, err
	}
	writing.Store(name, true)
	return &trackedFile{File: f, name: name}, nil
}
func (c *cameraFs) Create(name string) (afero.File, error) {
	return c.OpenFile(name, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o644)
}

var writing sync.Map

type trackedFile struct {
	afero.File
	name string
}

func (t *trackedFile) Close() error { err := t.File.Close(); writing.Delete(t.name); return err }

// ---------- the queue: every photo in the spool folder until piksnic has it ----------
type item struct {
	attempts int
	next     time.Time
	first    time.Time
	size     int64
	since    time.Time
}

var (
	queue = map[string]*item{}
	stats struct{ uploaded, duplicates, failed int }
)

func isPhoto(n string) bool {
	e := strings.ToLower(filepath.Ext(n))
	return (e == ".jpg" || e == ".jpeg") && !strings.HasPrefix(filepath.Base(n), ".")
}

func scan() {
	var files []string
	_ = filepath.WalkDir(spool, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if d.IsDir() && (d.Name() == "_failed" || (strings.HasPrefix(d.Name(), ".") && p != spool)) {
			return filepath.SkipDir
		}
		if !d.IsDir() && isPhoto(p) {
			files = append(files, p)
		}
		return nil
	})
	sort.Strings(files)
	now := time.Now()
	for _, f := range files {
		rel, _ := filepath.Rel(spool, f)
		parts := strings.SplitN(filepath.ToSlash(rel), "/", 2)
		if len(parts) < 2 || !userRe.MatchString(parts[0]) {
			continue
		}
		if _, busy := writing.Load("/" + parts[1]); busy {
			continue
		}
		st, err := os.Stat(f)
		if err != nil {
			continue
		}
		it := queue[f]
		if it == nil {
			it = &item{first: now, size: st.Size(), since: now}
			queue[f] = it
			continue
		}
		// Wait until the file has stopped growing for 2 s (some cameras close late).
		if st.Size() != it.size {
			it.size, it.since = st.Size(), now
			continue
		}
		if now.Sub(it.since) < 2*time.Second || now.Before(it.next) {
			continue
		}
		send(f, parts[0], it)
	}
	for f := range queue {
		if _, err := os.Stat(f); err != nil {
			delete(queue, f)
		}
	}
}

type httpErr struct {
	status int
	msg    string
}

func (e *httpErr) Error() string { return e.msg }

func send(file, user string, it *item) {
	name := filepath.Base(file)
	pass := logins.get(user)
	if pass == "" {
		giveUp(file, user, name, "camera login unknown on this laptop: connect the camera once more", true)
		return
	}
	it.attempts++
	err := upload(file, user, pass, name)
	if err == nil {
		delete(queue, file)
		_ = os.Remove(file)
		return
	}
	var he *httpErr
	status := 0
	if errors.As(err, &he) {
		status = he.status
	}
	age := time.Since(it.first)
	switch {
	case status == 401:
		giveUp(file, user, name, err.Error(), true)
		return
	case status == 400 || status == 404 || status == 413 || status == 415:
		giveUp(file, user, name, err.Error(), false)
		return
	case status == 403:
		if age > 24*time.Hour {
			giveUp(file, user, name, err.Error(), true)
			return
		}
		it.next = time.Now().Add(10 * time.Minute)
	default:
		wait := time.Duration(3<<min(it.attempts-1, 8)) * time.Second // 3 s, 6 s, 12 s ... up to 10 min
		if wait > 10*time.Minute {
			wait = 10 * time.Minute
		}
		it.next = time.Now().Add(wait)
	}
	say("  %s: %s - will try again", name, err.Error())
}

func giveUp(file, user, name, msg string, keep bool) {
	stats.failed++
	delete(queue, file)
	say("  %s: not uploaded - %s", name, msg)
	if pass := logins.get(user); pass != "" {
		b, _ := json.Marshal(map[string]any{"filename": name, "message": msg, "skipped": !keep})
		if r, err := apiPost(user, pass, "failed", "application/json", bytes.NewReader(b)); err == nil {
			r.Body.Close()
		}
	}
	dir := filepath.Join(spool, "_failed")
	_ = os.MkdirAll(dir, 0o755)
	_ = os.Rename(file, filepath.Join(dir, fmt.Sprintf("%d-%s", time.Now().Unix(), name)))
}

func upload(file, user, pass, name string) error {
	buf, err := os.ReadFile(file)
	if err != nil {
		return err
	}
	sum := sha256.Sum256(buf)
	hash := hex.EncodeToString(sum[:])
	b, _ := json.Marshal(map[string]string{"hash": hash, "filename": name})
	r, err := apiPost(user, pass, "check", "application/json", bytes.NewReader(b))
	if err != nil {
		return err
	}
	if r.StatusCode != 200 {
		defer r.Body.Close()
		return &httpErr{r.StatusCode, errText(r)}
	}
	var chk struct{ Duplicate bool }
	_ = json.NewDecoder(r.Body).Decode(&chk)
	r.Body.Close()
	if chk.Duplicate {
		stats.duplicates++
		say("  %s: already in piksnic, skipped", name)
		return nil
	}
	full, thumb, w, h, err := prepare(buf)
	if err != nil {
		return &httpErr{415, "not a readable JPEG: " + err.Error()}
	}
	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	part := func(field, fname string, data []byte) {
		hdr := textproto.MIMEHeader{}
		hdr.Set("Content-Disposition", fmt.Sprintf(`form-data; name="%s"; filename="%s"`, field, strings.ReplaceAll(fname, `"`, "")))
		hdr.Set("Content-Type", "image/jpeg")
		pw, _ := mw.CreatePart(hdr)
		_, _ = pw.Write(data)
	}
	part("full", "full.jpg", full)
	part("thumb", "thumb.jpg", thumb)
	_ = mw.WriteField("faces", "[]")
	_ = mw.WriteField("faces_failed", "1")
	_ = mw.WriteField("width", fmt.Sprint(w))
	_ = mw.WriteField("height", fmt.Sprint(h))
	_ = mw.WriteField("filename", name)
	_ = mw.WriteField("content_hash", hash)
	if len(buf) <= originalMax {
		part("original", name, buf)
	}
	_ = mw.Close()
	r, err = apiPost(user, pass, "upload", mw.FormDataContentType(), &body)
	if err != nil {
		return err
	}
	defer r.Body.Close()
	if r.StatusCode < 200 || r.StatusCode > 299 {
		return &httpErr{r.StatusCode, errText(r)}
	}
	var out struct{ Duplicate bool }
	_ = json.NewDecoder(r.Body).Decode(&out)
	if out.Duplicate {
		stats.duplicates++
		say("  %s: already in piksnic, skipped", name)
	} else {
		stats.uploaded++
		say("  %s: uploaded (%d today)", name, stats.uploaded)
	}
	return nil
}

// ---------- images ----------
func prepare(buf []byte) (full, thumb []byte, w, h int, err error) {
	src, err := jpeg.Decode(bytes.NewReader(buf))
	if err != nil {
		return
	}
	src = orient(src, exifOrientation(buf))
	enc := func(side, q int) ([]byte, int, int) {
		img := fit(src, side)
		var out bytes.Buffer
		_ = jpeg.Encode(&out, img, &jpeg.Options{Quality: q})
		return out.Bytes(), img.Bounds().Dx(), img.Bounds().Dy()
	}
	full, w, h = enc(2048, 85)
	if len(full) > fullMax {
		full, w, h = enc(2048, 70)
	}
	if len(full) > fullMax {
		full, w, h = enc(1600, 70)
	}
	thumb, _, _ = enc(520, 78)
	return
}

func fit(src image.Image, side int) image.Image {
	b := src.Bounds()
	sw, sh := b.Dx(), b.Dy()
	if sw <= side && sh <= side {
		return src
	}
	dw, dh := side, sh*side/sw
	if sh > sw {
		dw, dh = sw*side/sh, side
	}
	dst := image.NewRGBA(image.Rect(0, 0, max(dw, 1), max(dh, 1)))
	draw.CatmullRom.Scale(dst, dst.Bounds(), src, b, draw.Src, nil)
	return dst
}

// exifOrientation reads the EXIF orientation tag (1-8) from a JPEG; 1 when absent.
func exifOrientation(b []byte) int {
	if len(b) < 4 || b[0] != 0xFF || b[1] != 0xD8 {
		return 1
	}
	i := 2
	for i+4 <= len(b) {
		if b[i] != 0xFF {
			return 1
		}
		marker := b[i+1]
		if marker == 0xDA || marker == 0xD9 {
			return 1
		}
		size := int(binary.BigEndian.Uint16(b[i+2:]))
		if i+2+size > len(b) {
			return 1
		}
		seg := b[i+4 : i+2+size]
		if marker == 0xE1 && len(seg) > 14 && string(seg[:6]) == "Exif\x00\x00" {
			t := seg[6:]
			var bo binary.ByteOrder = binary.BigEndian
			if string(t[:2]) == "II" {
				bo = binary.LittleEndian
			}
			off := int(bo.Uint32(t[4:]))
			if off+2 > len(t) {
				return 1
			}
			n := int(bo.Uint16(t[off:]))
			for k := 0; k < n; k++ {
				e := off + 2 + k*12
				if e+12 > len(t) {
					return 1
				}
				if bo.Uint16(t[e:]) == 0x0112 {
					v := int(bo.Uint16(t[e+8:]))
					if v >= 1 && v <= 8 {
						return v
					}
					return 1
				}
			}
			return 1
		}
		i += 2 + size
	}
	return 1
}

func orient(src image.Image, o int) image.Image {
	if o <= 1 || o > 8 {
		return src
	}
	b := src.Bounds()
	w, h := b.Dx(), b.Dy()
	var dst *image.RGBA
	if o >= 5 {
		dst = image.NewRGBA(image.Rect(0, 0, h, w))
	} else {
		dst = image.NewRGBA(image.Rect(0, 0, w, h))
	}
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			var dx, dy int
			switch o {
			case 2:
				dx, dy = w-1-x, y
			case 3:
				dx, dy = w-1-x, h-1-y
			case 4:
				dx, dy = x, h-1-y
			case 5:
				dx, dy = y, x
			case 6:
				dx, dy = h-1-y, x
			case 7:
				dx, dy = h-1-y, w-1-x
			case 8:
				dx, dy = y, w-1-x
			}
			dst.Set(dx, dy, src.At(b.Min.X+x, b.Min.Y+y))
		}
	}
	return dst
}

// ---------- helpers ----------
func say(f string, a ...any) { fmt.Printf(time.Now().Format("15:04:05")+"  "+f+"\n", a...) }

func selfSigned() *tls.Config {
	key, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	tpl := &x509.Certificate{SerialNumber: big.NewInt(time.Now().UnixNano()), Subject: pkix.Name{CommonName: "piksnic camera"},
		NotBefore: time.Now().Add(-time.Hour), NotAfter: time.Now().AddDate(5, 0, 0), KeyUsage: x509.KeyUsageDigitalSignature,
		ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth}}
	der, _ := x509.CreateCertificate(rand.Reader, tpl, tpl, &key.PublicKey, key)
	return &tls.Config{Certificates: []tls.Certificate{{Certificate: [][]byte{der}, PrivateKey: key}}, MinVersion: tls.VersionTLS12}
}

// localIPs lists the laptop's Wi-Fi/LAN addresses, private ranges first.
func localIPs() []string {
	var out []string
	ifs, _ := net.Interfaces()
	for _, i := range ifs {
		if i.Flags&net.FlagUp == 0 || i.Flags&net.FlagLoopback != 0 {
			continue
		}
		addrs, _ := i.Addrs()
		for _, a := range addrs {
			if n, ok := a.(*net.IPNet); ok && n.IP.To4() != nil && n.IP.IsPrivate() {
				out = append(out, n.IP.String())
			}
		}
	}
	return out
}

func fatal(f string, a ...any) {
	fmt.Printf("\n"+f+"\n", a...)
	if !*noPause {
		fmt.Println("\nPress Enter to close.")
		_, _ = fmt.Scanln()
	}
	os.Exit(1)
}

func main() {
	flag.Parse()
	log.SetOutput(io.Discard) // the FTP library's own logs are not for photographers
	home, _ := os.UserHomeDir()
	spool = *dataDir
	if spool == "" {
		spool = filepath.Join(home, "Pictures", "piksnic Camera")
	}
	if err := os.MkdirAll(spool, 0o755); err != nil {
		fatal("Could not make the folder %s: %v", spool, err)
	}
	logins = &creds{m: map[string]string{}, f: filepath.Join(spool, ".logins.json")}
	if b, err := os.ReadFile(logins.f); err == nil {
		_ = json.Unmarshal(b, &logins.m)
	}

	ports := []int{21, 2121}
	if *portFlag != 0 {
		ports = []int{*portFlag}
	}
	var srv *ftpserver.FtpServer
	port := 0
	for _, p := range ports {
		d := &mainDriver{port: p, tlsConf: selfSigned(), misses: map[string][]time.Time{}}
		s := ftpserver.NewFtpServer(d)
		if err := s.Listen(); err == nil {
			srv, port = s, p
			break
		}
	}
	if srv == nil {
		fatal("Could not start: FTP port %v is in use by another program on this laptop.", ports)
	}
	go func() {
		if err := srv.Serve(); err != nil {
			fatal("Camera server stopped: %v", err)
		}
	}()

	fmt.Println("==============================================================")
	fmt.Println("  piksnic Camera " + version + " - keep this window open while you shoot")
	fmt.Println("==============================================================")
	ips := localIPs()
	if len(ips) == 0 {
		fmt.Println("  This laptop is not on a Wi-Fi network yet. Join one (or turn on")
		fmt.Println("  its hotspot), then close and open this app again.")
	} else {
		fmt.Println("  In the camera's FTP settings enter:")
		fmt.Printf("    Server / Host:  %s\n", ips[0])
		for _, ip := range ips[1:] {
			fmt.Printf("                    (or %s if the camera is on that network)\n", ip)
		}
		fmt.Printf("    Port:           %d\n", port)
		fmt.Println("    Passive mode:   On      Secure (FTPS): Off")
		fmt.Println("    Username and password: the camera login from the project's Live tab")
	}
	fmt.Printf("  Photos wait in %s until piksnic has them.\n", spool)
	fmt.Println("--------------------------------------------------------------")

	go func() {
		for range time.Tick(time.Second) {
			scan()
		}
	}()
	select {}
}
