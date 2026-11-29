// About us (/about): one seamless page over a warm window-light background, same header as the landing page.
import { landingTop } from './landing.js';

// Brands shown under "100+ Brands We've Worked With": genuine collaborations only (confirmed by the owner, 29 Nov 2026).
// Logo files in public/brands/. Kind: m = one-colour logo drawn in white, c = logo in its own colours, a = app icon (own colours, larger).
const BRANDS = [
  ['canon.svg', 'Canon', 'c'], ['nikon.svg', 'Nikon', 'c'], ['photoshop.svg', 'Photoshop', 'a'], ['sony.svg', 'Sony', 'm'], ['fujifilm.svg', 'Fujifilm', 'c'],
  ['lightroom.svg', 'Lightroom', 'a'], ['dji.svg', 'DJI', 'm'], ['leica.svg', 'Leica', 'c'], ['premierepro.svg', 'Premiere Pro', 'a'],
  ['panasonic.svg', 'Panasonic Lumix', 'c'], ['sigma.svg', 'Sigma', 'm'], ['davinciresolve.svg', 'DaVinci Resolve', 'a'], ['tamron.svg', 'Tamron', 'c'],
  ['finalcutpro.png', 'Final Cut Pro', 'a'], ['godox.svg', 'Godox', 'c'], ['hasselblad.svg', 'Hasselblad', 'm'], ['captureone.png', 'Capture One', 'a'],
  ['profoto.svg', 'Profoto', 'm'], ['red.png', 'RED', 'c'], ['aftershoot.png', 'Aftershoot', 'c'], ['blackmagicdesign.svg', 'Blackmagic Design', 'c'],
  ['pixieset.svg', 'Pixieset', 'm'], ['porsche.png', 'Porsche', 'c'], ['honda.svg', 'Honda', 'c'],
];
// Official logos in their own colours (c, a). Brands whose official logo is one colour (Sony, DJI, Sigma,
// Hasselblad, Profoto, Pixieset) use their official white version on the dark tiles (m).
// Column drop, in half tiles, giving the staggered skyline.
const DROP = [1, 2, 1, 0, 1, 2, 1, 2, 1, 0, 1, 2];

function brandWall(el) {
  const cols = matchMedia('(max-width:700px)').matches ? 5 : 12;
  const rows = Math.max(3, Math.ceil(BRANDS.length / cols));
  const tile = ([file, name, kind], extra) => {
    const hide = extra ? ' aria-hidden="true"' : '';
    const logo = kind === 'm' ? `<i style="--logo:url(/brands/${file})" role="img" aria-label="${name}"></i>`
      : `<img src="/brands/${file}" alt="${extra ? '' : name}" loading="lazy" decoding="async">`;
    return `<span class="ab-tile ab-${kind}" title="${name}"${hide}>${logo}</span>`;
  };
  // Filled row by row, so the best-known brands sit in the clear top rows; spare spots repeat the list.
  el.innerHTML = Array.from({ length: cols }, (_, c) => `<div class="ab-col" style="--drop:${DROP[c]}">${Array.from({ length: rows }, (_, r) => {
    const k = r * cols + c;
    return tile(BRANDS[k % BRANDS.length], k >= BRANDS.length);
  }).join('')}</div>`).join('');
}

export function aboutPage(app, session) {
  const u = session.user;
  const dash = u ? (u.role === 'photographer' ? '/studio' : '/couple') : null;
  document.body.className = 'lx-body ab-body';
  document.title = 'About us · piksnic';
  document.querySelector('link[rel=canonical]')?.setAttribute('href', 'https://www.piksnic.com/about');
  app.innerHTML = `
  <div class="ab-bg" aria-hidden="true"></div>
  <div class="ab-page">
    ${landingTop('about', dash)}
    <main class="ab-copy">
      <h2 class="ab-title ab-in">About us</h2>
      <h1 class="ab-in">Built by photographers.<br>Designed for photographers.</h1>
      <p class="ab-in">With years of hands-on experience in photography, working with leading brands and managing creative projects, we understand the ground reality of running a photography business.</p>
      <p class="ab-in">Photography is more than capturing beautiful moments. It’s about managing clients, organising thousands of photos, marketing your work, building a brand and delivering a professional experience.</p>
      <p class="ab-in">We’ve experienced these challenges ourselves, and that’s exactly why we built <span class="pk-name">piksnic</span>.</p>
      <p class="ab-in">Our vision is to bring photography, technology, business management and branding together through one clean, intuitive platform that helps photographers work smarter, present their work professionally and grow their businesses.</p>
      <p class="ab-in">We want photographers to focus on their creativity while <span class="pk-name">piksnic</span> simplifies everything behind the scenes.</p>
      <p class="ab-in ab-close"><b>Because great photography deserves an equally great experience.</b></p>
      ${dash ? '' : '<div class="lx-btns ab-in"><a class="lx-btn light" href="/signup" data-link>Start for free</a></div>'}
    </main>
    <section class="ab-brands" aria-labelledby="ab-brands-h">
      <h2 id="ab-brands-h" class="ab-in">100+ Brands We’ve Worked With</h2>
      <div class="ab-wall ab-in"></div>
    </section>
  </div>`;
  const wall = app.querySelector('.ab-wall');
  brandWall(wall);
  const mq = matchMedia('(max-width:700px)');
  mq.addEventListener('change', function redo() { if (!wall.isConnected) return mq.removeEventListener('change', redo); brandWall(wall); });
  // Paragraphs rise in one after another as they come into view.
  const items = app.querySelectorAll('.ab-in');
  if (!('IntersectionObserver' in window)) return items.forEach((el) => el.classList.add('on'));
  const io = new IntersectionObserver((list) => list.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('on'); io.unobserve(e.target); } }), { rootMargin: '0px 0px -6% 0px' });
  items.forEach((el, i) => { el.style.transitionDelay = `${Math.min(i, 4) * 90}ms`; io.observe(el); });
}
