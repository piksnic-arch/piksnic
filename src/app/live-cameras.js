// Live Camera Upload: which cameras can send photos over FTP/FTPS, and how to set them up.
// Based on the camera makers' manuals and Sony's own compatibility table. Models marked "accessory" need the
// maker's wireless/LAN transmitter or a firmware update. Always run one test shot before the event.
export const CAMERAS = [
  { brand: 'Canon', protocols: 'FTP · FTPS',
    builtIn: ['EOS R1', 'EOS R3', 'EOS R5 Mark II', 'EOS R5', 'EOS R6 Mark III', 'EOS R6 Mark II', 'EOS R6', 'EOS-1D X Mark III', 'EOS 5D Mark IV', 'EOS-1D X Mark II (wired LAN)'],
    accessory: ['EOS R', 'EOS 5D Mark III', 'EOS 5DS / 5DS R', 'EOS 7D Mark II'],
    note: '' },
  { brand: 'Sony', protocols: 'FTP · FTPS',
    builtIn: ['α1 II', 'α1', 'α9 III', 'α9 II', 'α9', 'α7R VI', 'α7R V', 'α7R IVA / IV', 'α7R IIIA / III', 'α7S III', 'α7 V', 'α7 IV', 'α7 III', 'α7CR', 'α7C II', 'α7C'],
    accessory: [],
    note: 'APS-C bodies (α6000 series) do not have FTP transfer.' },
  { brand: 'Nikon', protocols: 'FTP · FTPS',
    builtIn: ['Z9', 'Z8', 'Z6III', 'Zf', 'Z5II', 'Z50II', 'D6', 'D5 (wired LAN)'],
    accessory: ['Z7II', 'Z6II', 'Z7', 'Z6', 'D850', 'D780', 'D500'],
    note: 'Nikon officially supports only local FTP servers, so test the connection before the event.' },
  { brand: 'Fujifilm', protocols: 'FTP',
    builtIn: ['X-H2S', 'X-H2', 'GFX100 II'],
    accessory: [],
    note: 'Needs the latest camera firmware (or the FT-XH grip). Test before the event.' },
];

// Steps per brand. {host}, {port}, {user}, {pass}, {mode} are filled in when a camera login is shown.
export const SETUP = [
  { brand: 'Canon', steps: [
    'MENU → Network → Network settings: turn Network On.',
    'MENU → Network → Connection option settings → FTP transfer → SET1 → Add with wizard.',
    'Join a network: the venue Wi-Fi or your phone’s hotspot.',
    'FTP mode: {mode}. Server address: {host}. Port: {port}. Passive mode: Enable. Proxy: Do not use.',
    'Login: username {user}, password {pass}. Target folder: root folder.',
    'FTP transfer settings: Auto transfer Enable, image type JPEG (or JPEG of RAW+JPEG).',
  ] },
  { brand: 'Sony', steps: [
    'MENU → Network → FTP Transfer → Server Setting → Server 1.',
    'Host name: {host}. Secure protocol: {secure}. Port: {port}. Passive mode: On. Directory: leave empty.',
    'User name: {user}. Password: {pass}.',
    'Network → Wi-Fi: Access Point Set. → choose the venue Wi-Fi or your phone’s hotspot.',
    'FTP Transfer → FTP Transfer Func.: On. Auto FTP Transfer: On. Transfer target file type: JPEG.',
  ] },
  { brand: 'Nikon', steps: [
    'MENU → Network menu → Connect to FTP server → Network settings → Create profile.',
    'Choose Wi-Fi (or Ethernet), then the venue Wi-Fi or your phone’s hotspot.',
    'Server type: {mode} (for FTPS, load the root certificate first). Address: {host}. Port: {port}. Passive mode: On.',
    'Login: username {user}, password {pass}. Destination folder: home folder.',
    'Upload options: Auto upload On, upload file type JPEG.',
  ] },
  { brand: 'Fujifilm', steps: [
    'MENU → Network/USB setting → FTP transfer settings → Server settings.',
    'Server address: {host}. Port: {port}. Passive mode: On. Login: {user} / {pass}.',
    'Join the venue Wi-Fi or your phone’s hotspot, then turn on Auto image transfer order.',
  ] },
];

export const TIPS = [
  'Camera and laptop must be on the same Wi-Fi. No venue Wi-Fi? Turn on the laptop’s hotspot and join it from the camera; the laptop stays online through its other connection or a phone (USB tethering).',
  'Keep piksnic Camera open and the laptop awake. If the internet drops, photos wait on the laptop and go up by themselves later.',
  'Send JPEG files. RAW and video files are skipped (RAW+JPEG works: only the JPEG is sent).',
  'Over mobile data, a medium-size JPEG arrives faster than a full-size one.',
  'If the signal drops, the camera and the app both retry. A photo sent twice is stored once.',
  'Use one camera login per camera or second shooter, so you can see who sent what and turn one off.',
];

export const fillStep = (s, c) => s
  .replace('{host}', c.host || 'your piksnic server').replace('{port}', String(c.port || 21))
  .replace('{user}', c.user || 'your camera username').replace('{pass}', c.pass || 'your camera password')
  .replace('{mode}', c.ftps ? 'FTPS' : 'FTP').replace('{secure}', c.ftps ? 'On' : 'Off');
