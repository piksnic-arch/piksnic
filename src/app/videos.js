import { api, esc, toast, confirmBox, field, modal } from './ui.js';

const urlFor = (v) => `/api/videos/${v.id}`;
export function videoCard(v, { owner = false, events = [] } = {}) {
  return `<article class="video-card"><video controls ${owner || v.download ? '' : 'controlslist="nodownload"'} playsinline preload="none" aria-label="${esc(v.title)}" src="${urlFor(v)}"></video>
    <div class="video-info"><h3>${esc(v.title)}</h3><p class="small muted">${(v.bytes / 1024 ** 2).toFixed(1)} MB</p>
    ${owner || v.download ? `<a class="btn sm ghost" href="${urlFor(v)}?download=1" download>Download video</a>` : ''}
    ${owner ? `<form data-video-edit="${v.id}"><label>Title<input name="title" required maxlength="120" value="${esc(v.title)}"></label>${sections(events, v.event_id)}<div class="btns"><button class="btn sm dark">Save changes</button><button type="button" class="btn sm ghost" data-video-delete="${v.id}">Delete video</button></div></form>` : ''}</div></article>`;
}
function sections(events, selected) {
  return `<label>Section<select name="event_id"><option value="">Unassigned</option>${events.map(e => `<option value="${e.id}" ${e.id === selected ? 'selected' : ''}>${esc(e.name)}</option>`).join('')}</select></label>`;
}
export async function videoTab(el, d) {
  const path = `/weddings/${d.wedding.id}/videos`;
  const { videos, enabled, max_bytes } = await api(path);
  const refresh = () => videoTab(el, d);
  el.innerHTML = `<div class="head-row"><div><h2 class="h2">Videos</h2><p class="muted">Upload clips and move them between sections in the same gallery as your photos.</p></div><button class="btn ghost" data-video-section>New section</button></div>
    ${enabled ? `<section class="card"><h3>Upload a video</h3><p class="muted">MP4 (H.264 recommended) or WebM, up to ${Math.round(max_bytes / 1024 ** 2)} MB each. Each video uses its actual file size, one storage slot and one upload credit.</p>
    <form data-video-upload class="video-form"><label>Video file<input type="file" name="file" required accept=".mp4,.webm,video/mp4,video/webm"></label><label>Title<input name="title" required maxlength="120"></label>${sections(d.events)}<button class="btn dark">Upload video</button><p role="status" data-video-status></p></form></section>` : '<p class="card">Video uploads are unavailable until private cloud storage is connected.</p>'}
    ${videos.length ? `<div class="video-grid">${videos.map(v => videoCard(v, { owner: true, events: d.events })).join('')}</div>` : '<p class="muted">No videos yet.</p>'}`;
  el.querySelector('[data-video-section]').onclick = () => modal({
    title: 'New gallery section', submitLabel: 'Create section',
    html: field('Section name', 'name', { attrs: 'required maxlength="80"', placeholder: 'Ceremony' }),
    onSubmit: async ({ name }) => {
      const { id } = await api(`/weddings/${d.wedding.id}/events`, { method: 'POST', body: { name } });
      d.events.push({ id, name });
      const selects = el.querySelectorAll('select[name=event_id]');
      selects.forEach(select => select.add(new Option(name, id)));
      const uploadSection = el.querySelector('[data-video-upload] select');
      if (uploadSection) uploadSection.value = id;
      toast('Section created');
    },
  });
  const form = el.querySelector('[data-video-upload]');
  if (form) {
    const fileInput = form.elements.file, title = form.elements.title, status = form.querySelector('[data-video-status]');
    fileInput.onchange = () => { if (!title.value.trim()) title.value = (fileInput.files[0]?.name || '').replace(/\.[^.]+$/, '').slice(0, 120); };
    form.onsubmit = async e => {
      e.preventDefault(); const file = fileInput.files[0], format = file?.name.split('.').pop().toLowerCase();
      if (!file || !['mp4', 'webm'].includes(format) || file.size > max_bytes) return toast('Choose an MP4 or WebM file up to 32 MB.', 'bad');
      const button = form.querySelector('button'); button.disabled = true; status.textContent = 'Uploading video…';
      try {
        const q = new URLSearchParams({ title: title.value.trim(), format, event_id: form.elements.event_id.value });
        await api(path + '?' + q, { method: 'POST', form: file, headers: { 'content-type': `video/${format}` } });
        toast('Video uploaded'); await refresh();
      } catch (ex) { status.textContent = ex.message; button.disabled = false; }
    };
  }
  el.querySelectorAll('[data-video-edit]').forEach(form => form.onsubmit = async e => {
    e.preventDefault();
    try { await api(`/videos/${form.dataset.videoEdit}`, { method: 'PATCH', body: { title: form.elements.title.value, event_id: form.elements.event_id.value } }); toast('Video updated'); await refresh(); }
    catch (ex) { toast(ex.message, 'bad'); }
  });
  el.querySelectorAll('[data-video-delete]').forEach(button => button.onclick = async () => {
    if (!await confirmBox('Permanently delete this video from the gallery and free its storage?', 'Delete video')) return;
    try { await api(`/videos/${button.dataset.videoDelete}`, { method: 'DELETE' }); toast('Video deleted'); await refresh(); }
    catch (ex) { toast(ex.message, 'bad'); }
  });
}
