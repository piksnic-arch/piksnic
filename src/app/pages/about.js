// About us (/about): one seamless page over a warm window-light background, same header as the landing page.
import { landingTop } from './landing.js';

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
      <p class="lx-eye ab-in"><i></i>About us</p>
      <h1 class="ab-in">Built by photographers.<br>Designed for photographers.</h1>
      <p class="ab-in">With years of hands-on experience in photography, working with leading brands and managing creative projects, we understand the ground reality of running a photography business.</p>
      <p class="ab-in">Photography is more than capturing beautiful moments. It’s about managing clients, organising thousands of photos, marketing your work, building a brand and delivering a professional experience.</p>
      <p class="ab-in">We’ve experienced these challenges ourselves, and that’s exactly why we built <span class="pk-name">piksnic</span>.</p>
      <p class="ab-in">Our vision is to bring photography, technology, business management and branding together through one clean, intuitive platform that helps photographers work smarter, present their work professionally and grow their businesses.</p>
      <p class="ab-in">We want photographers to focus on their creativity while <span class="pk-name">piksnic</span> simplifies everything behind the scenes.</p>
      <p class="ab-in ab-close"><b>Because great photography deserves an equally great experience.</b></p>
      <div class="lx-btns ab-in"><a class="lx-btn light" href="${dash || '/signup'}" data-link>${dash ? 'Open dashboard' : 'Start for free'}</a></div>
    </main>
  </div>`;
  // Paragraphs rise in one after another as they come into view.
  const items = app.querySelectorAll('.ab-in');
  if (!('IntersectionObserver' in window)) return items.forEach((el) => el.classList.add('on'));
  const io = new IntersectionObserver((list) => list.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('on'); io.unobserve(e.target); } }), { rootMargin: '0px 0px -6% 0px' });
  items.forEach((el, i) => { el.style.transitionDelay = `${Math.min(i, 4) * 90}ms`; io.observe(el); });
}
