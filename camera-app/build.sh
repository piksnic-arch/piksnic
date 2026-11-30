#!/bin/sh
# Builds the piksnic Camera laptop app into public/downloads/ (served by the site). Needs Go 1.22+ and python3.
#   sh camera-app/build.sh
set -e
cd "$(dirname "$0")"
out=../public/downloads
tmp=$(mktemp -d)
mkdir -p "$out"
b() { CGO_ENABLED=0 GOOS=$1 GOARCH=$2 go build -trimpath -ldflags "-s -w" -o "$tmp/$3" .; }
b windows amd64 piksnic-camera.exe
b darwin arm64 piksnic-camera-arm64
b darwin amd64 piksnic-camera-x86_64
b linux amd64 piksnic-camera
cp "$tmp/piksnic-camera.exe" "$out/piksnic-camera-windows.exe"
# Mac: one zip for Apple-chip and Intel Macs. Double-click "piksnic Camera.command" (first time: right-click → Open).
cat > "$tmp/piksnic Camera.command" <<'EOF'
#!/bin/sh
cd "$(dirname "$0")"
xattr -dr com.apple.quarantine . 2>/dev/null
exec "./piksnic-camera-$(uname -m)"
EOF
python3 - "$tmp" "$out" <<'EOF'
import sys, zipfile, os
tmp, out = sys.argv[1], sys.argv[2]
def z(name, files):
    with zipfile.ZipFile(os.path.join(out, name), 'w', zipfile.ZIP_DEFLATED) as f:
        for src, arc in files:
            i = zipfile.ZipInfo(arc, (2026, 1, 1, 0, 0, 0)); i.external_attr = 0o100755 << 16; i.compress_type = zipfile.ZIP_DEFLATED
            f.writestr(i, open(os.path.join(tmp, src), 'rb').read())
z('piksnic-camera-mac.zip', [(n, 'piksnic Camera/' + n) for n in ['piksnic Camera.command', 'piksnic-camera-arm64', 'piksnic-camera-x86_64']])
z('piksnic-camera-linux.zip', [('piksnic-camera', 'piksnic-camera')])
EOF
rm -rf "$tmp"
ls -la "$out"
