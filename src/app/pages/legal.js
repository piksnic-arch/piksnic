// Privacy Policy and Terms of Service (/privacy, /terms). Written for India's DPDP Act 2023; have a lawyer review.
import { logoHtml } from '../ui.js';

const UPDATED = '29 November 2026';
const CONTACT = 'support@piksnic.com';

const privacy = `
<h1>Privacy Policy</h1>
<p class="legal-date">Last updated ${UPDATED}</p>
<p>piksnic ("we", "us") is a photo delivery service for photographers, their clients and event guests. This policy explains what personal data we process, why, and the rights you have under India's Digital Personal Data Protection Act, 2023 ("DPDP Act") and other applicable law.</p>

<h2>Who is responsible</h2>
<p>For photographer accounts and the running of the service, piksnic is the <b>Data Fiduciary</b>. For the photos a photographer uploads and the people in them, the <b>photographer (studio) decides</b> why and how those photos are shared; we process them on the photographer's behalf and only to provide the service.</p>

<h2>What we collect</h2>
<ul>
  <li><b>Account details:</b> name, email, password (stored only as a salted hash), and optionally phone, city, studio name, website and GSTIN. If you sign in with Google we receive your name, email and a Google account ID.</li>
  <li><b>Photos and videos</b> uploaded by photographers, with file names, sizes and folders.</li>
  <li><b>Face codes:</b> to let guests find their photos, faces in uploaded photos and in a guest's selfie are turned into a list of 128 numbers ("face code") <b>inside your browser</b>. Only these numbers are sent to us, never the selfie itself. A face code cannot be turned back into a picture.</li>
  <li><b>Gallery activity:</b> which gallery keys you used, photos you selected or downloaded, and when.</li>
  <li><b>Technical data:</b> a login cookie, IP address and basic logs used for security and to keep the service running. We do not use advertising or tracking cookies.</li>
</ul>

<h2>Why we use it</h2>
<ul>
  <li>To create and secure your account and let you sign in.</li>
  <li>To store, show and deliver photos only to the people the photographer has given a key to.</li>
  <li>To match a guest's selfie to their photos, <b>only when the guest chooses to search</b> (this is your consent, and you can withdraw it at any time).</li>
  <li>To send service emails such as password resets and account notices.</li>
  <li>To prevent abuse (for example limiting repeated login attempts) and to keep backups.</li>
</ul>
<p>We do not sell personal data and we do not use your photos or face codes to train any model.</p>

<h2>Who can see your data</h2>
<ul>
  <li><b>The photographer</b> who runs the gallery sees the photos, selections and the names and emails of people who joined with a key.</li>
  <li><b>Clients and guests</b> see only what their key allows. Guests see only the photos matched to their own face.</li>
  <li><b>Service providers</b> who process data for us under contract: Cloudflare (hosting, database and photo storage), Google (optional sign-in) and our email provider (service emails). Data may be processed outside India on their infrastructure, with appropriate safeguards.</li>
  <li>Authorities, when the law requires it.</li>
</ul>

<h2>How long we keep it</h2>
<ul>
  <li>Photos and videos stay until the photographer deletes them. Deleted photos are kept for <b>30 days</b> so mistakes can be undone, then erased, including from backups.</li>
  <li>A guest's face codes are deleted when the guest chooses "Forget me" in the gallery, or when the photographer deletes the project.</li>
  <li>Account data stays while the account is active. When you ask us to delete your account we erase it within 30 days, except what the law requires us to keep (for example invoices).</li>
</ul>

<h2>Your rights</h2>
<p>You can ask to <b>access</b> a summary of your personal data, to <b>correct</b> or <b>update</b> it, to <b>erase</b> it, to <b>withdraw consent</b> (for example for selfie search), and to <b>nominate</b> someone to act for you. Write to <a href="mailto:${CONTACT}">${CONTACT}</a>. We answer within 30 days. If you are in a gallery, you can also contact the photographer who shared it.</p>

<h2>Children</h2>
<p>Accounts are for people aged 18 or over. Photos of children may appear in galleries uploaded by photographers; the photographer is responsible for having the consent of a parent or guardian. Parents can ask us or the photographer to remove a child's photos or face codes.</p>

<h2>Security</h2>
<p>All traffic is encrypted (HTTPS). Photos sit in private storage and are only served after checking the viewer's access. Passwords are hashed, login attempts are limited, and data is backed up daily. No system is perfectly secure; if a breach affects you, we will tell you and the Data Protection Board as the law requires.</p>

<h2>Grievance Officer</h2>
<p>For any complaint about your personal data, contact our Grievance Officer at <a href="mailto:${CONTACT}">${CONTACT}</a>. If you are not satisfied with our answer, you may complain to the Data Protection Board of India.</p>

<h2>Changes</h2>
<p>We will post any change here with a new date, and email account holders about important changes.</p>`;

const terms = `
<h1>Terms of Service</h1>
<p class="legal-date">Last updated ${UPDATED}</p>
<p>These terms are an agreement between you and piksnic for the use of www.piksnic.com. By creating an account or opening a gallery you accept them.</p>

<h2>The service</h2>
<p>piksnic lets photographers store photos and videos, deliver private galleries, collect client selections and let guests find their photos with a selfie. Features and limits depend on the plan shown on the pricing page.</p>

<h2>Accounts</h2>
<ul>
  <li>You must be 18 or over and give accurate details.</li>
  <li>Keep your password and gallery keys private. You are responsible for activity under your account and for the keys you share.</li>
  <li>Tell us at once at <a href="mailto:${CONTACT}">${CONTACT}</a> if you think your account was misused.</li>
</ul>

<h2>Photographers' responsibilities</h2>
<ul>
  <li>You own your photos, or have the right to upload and share them. You keep all rights in your work; you give us only the permission needed to store, process and show it to the people you choose.</li>
  <li>You are responsible for having a lawful basis (such as consent from your client and, for children, their parent or guardian) to photograph people, share their photos, and offer selfie search to guests.</li>
  <li>You tell your clients and guests how their photos are shared, and respond to their requests to remove photos.</li>
</ul>

<h2>Acceptable use</h2>
<p>Do not upload unlawful content, content you have no right to share, sexual content involving minors, or content that harasses or invades someone's privacy. Do not try to break into accounts, guess keys, overload the service or copy it. We may remove content or suspend accounts that break these rules.</p>

<h2>Plans, payments and storage</h2>
<ul>
  <li>The Free plan includes the limits shown on the pricing page. Paid plans, when offered, are billed in advance in Indian rupees; prices exclude GST.</li>
  <li>If a paid plan ends, your account moves to Free limits. Photos are not deleted automatically, but you may not upload more until you are within the limits.</li>
  <li>Deleted photos can be restored for 30 days, then they are gone for good. Please keep your own copy of important work: piksnic is a delivery service, not your only archive.</li>
</ul>

<h2>Availability</h2>
<p>We work to keep piksnic available and your data backed up, but the service is provided "as is" and may sometimes be interrupted for maintenance or reasons outside our control.</p>

<h2>Liability</h2>
<p>To the extent the law allows, piksnic is not liable for indirect or consequential loss, or for loss of profits or business. Our total liability for any claim is limited to the amount you paid us in the 12 months before the claim (or ₹1,000 if you paid nothing). Nothing here limits liability that cannot be limited by law.</p>

<h2>Ending your account</h2>
<p>You can stop using piksnic at any time and ask us to delete your account. We may end accounts that seriously or repeatedly break these terms, with notice where reasonable, and give you a chance to download your photos.</p>

<h2>Law and disputes</h2>
<p>These terms are governed by the laws of India. Courts in India have jurisdiction over any dispute. Please contact us first at <a href="mailto:${CONTACT}">${CONTACT}</a>; most issues are solved quickly that way.</p>

<h2>Changes</h2>
<p>We may update these terms. We will post the new version here with a new date and tell account holders about important changes before they apply.</p>`;

export function legalPage(app, which) {
  document.body.className = 'glass ob-page' + (localStorage.getItem('theme') === 'dusk' ? ' dusk' : '');
  document.title = (which === 'privacy' ? 'Privacy Policy' : 'Terms of Service') + ' · piksnic';
  document.querySelector('link[rel=canonical]')?.setAttribute('href', 'https://www.piksnic.com/' + which);
  app.innerHTML = `
  <header class="fr-top"><a class="fr-brand" href="/" data-link aria-label="piksnic home">${logoHtml()}</a></header>
  <main class="legal">${which === 'privacy' ? privacy : terms}
    <nav class="legal-nav"><a href="/" data-link>Home</a><a href="${which === 'privacy' ? '/terms' : '/privacy'}" data-link>${which === 'privacy' ? 'Terms of Service' : 'Privacy Policy'}</a><a href="mailto:${CONTACT}">Contact</a></nav>
  </main>`;
}
