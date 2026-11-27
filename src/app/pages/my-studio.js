import { api, esc, fmtDate } from '../ui.js';

// Studio business tools live here; project and photo work stays in Projects.
export async function myStudioView(view) {
  const quotations = await api('/quotations');
  if (!view.isConnected) return;
  view.innerHTML = `<div class="pad my-studio">
    <div class="head-row"><h1 class="display">My Studio</h1></div>
    <p class="muted">Your business tools, together in one place.</p>
    <div class="cards2 studio-tools">
      <section class="card studio-tool" aria-labelledby="quotation-tool-title">
        <h2 id="quotation-tool-title">Quotations</h2>
        <p class="muted">Create a proposal with your photos, branding and pricing. Download a PDF or share it with your client.</p>
        <div class="btns"><a class="btn dark" href="/studio/quotations/new" data-link>New quotation</a><a class="link" href="/studio/quotations" data-link>View all${quotations.length ? ` (${quotations.length})` : ''}</a></div>
      </section>
      <section class="card studio-tool" aria-labelledby="portfolio-tool-title">
        <h2 id="portfolio-tool-title">Portfolio website</h2>
        <p class="muted">A beautiful home for your best work, your story and enquiries.</p>
        <a class="btn dark" href="/studio/portfolio" data-link>Edit portfolio</a>
      </section>
    </div>
    ${quotations.length ? `<section class="studio-recent"><div class="head-row"><h2 class="h2">Recent quotations</h2><a href="/studio/quotations" data-link class="link">View all</a></div><ul class="rows">${quotations.slice(0,4).map(q=>`<li><a class="row" href="/studio/quotations/${q.id}" data-link><span class="grow"><b>${esc(q.document.client)}</b><small>${esc([q.document.event,q.document.date ? fmtDate(q.document.date) : ''].filter(Boolean).join(' · '))}</small></span><span class="small muted">${esc(q.document.number)}</span></a></li>`).join('')}</ul></section>` : ''}
  </div>`;
}
