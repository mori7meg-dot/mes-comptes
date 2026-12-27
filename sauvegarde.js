/* Sauvegarde automatique.
   Le téléphone reste la référence. Dans le cloud : un document « etat » (petit) et une copie par jour.
   Rien n'est jamais remplacé, d'un côté ou de l'autre, sans qu'une copie en soit gardée. */
import { actif, connecter } from './nuage.js';

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const appli = window.mesComptes;
const CLE = 'mes-comptes-nuage', JOURS = 30, AVANT = 10, MAX = 950000;
const pad = n => String(n).padStart(2, '0');
const jourDe = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const heure = d => `${d.getHours()} h ${pad(d.getMinutes())}`;
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
const compte = o => Object.values(o.months || {}).reduce((s, m) => s + Object.values(m.e || {}).filter(Boolean).length, 0);
const operations = n => `${n} opération${n > 1 ? 's' : ''}`;
function quand(t) {
  const d = new Date(t), h = new Date(); h.setDate(h.getDate() - 1);
  const j = jourDe(d) === jourDe(new Date()) ? "aujourd'hui" : jourDe(d) === jourDe(h) ? 'hier' : 'le ' + d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
  return `${j} à ${heure(d)}`;
}

async function serrer(texte) {
  const b = new Uint8Array(await new Response(new Blob([texte]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
  let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  return btoa(s);
}
async function ouvrir(z) {
  const b = Uint8Array.from(atob(z), c => c.charCodeAt(0));
  return JSON.parse(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).text());
}

let meta = {};
try { meta = JSON.parse(localStorage.getItem(CLE) || '{}') || {}; } catch { meta = {}; }
const garder = () => { try { localStorage.setItem(CLE, JSON.stringify(meta)); } catch {} };

let nuage = null, moi = null, pret = false;
let version = 0, applique = false, occupe = false, encore = false, choix = null, copies = null, minuteur;
let etat = 'attente', message = '';
const dire = (e, m = '') => { etat = e; message = m; dessiner(); };

function appliquer(o) { applique = true; try { appli.remplacer(o); } finally { applique = false; } }

async function document_(o) {
  const z = await serrer(JSON.stringify(o));
  if (z.length > MAX) throw Object.assign(new Error('taille'), { code: 'taille' });
  return { at: Date.now(), n: compte(o), z };
}
/* Liste des copies après ajout ; renvoie aussi celles qui sont trop vieilles. */
function ranger(liste, ajouts) {
  const m = new Map((liste || []).map(c => [c.id, c]));
  for (const [id, d] of Object.entries(ajouts)) m.set(id, { id, at: d.at, n: d.n });
  const tout = [...m.values()].sort((a, b) => b.at - a.at);
  const jours = tout.filter(c => !c.id.startsWith('avant-')), av = tout.filter(c => c.id.startsWith('avant-')).sort((a, b) => b.id.localeCompare(a.id));
  const gardees = [...jours.slice(0, JOURS), ...av.slice(0, AVANT)].sort((a, b) => b.at - a.at);
  return { gardees, vieilles: tout.filter(c => !gardees.includes(c)).map(c => c.id) };
}
async function envoyer(distant, ajouts, dernier) {
  const { gardees, vieilles } = ranger(distant?.copies, ajouts);
  const d = gardees.find(c => c.id === dernier), rev = uid();
  meta.envoi = rev; garder(); /* si la réponse se perd en route, on reconnaîtra notre propre envoi */
  await nuage.ecrire(distant?.rev ?? null, { ...ajouts, etat: { rev, at: d.at, n: d.n, dernier, copies: gardees } }, vieilles);
  meta.rev = rev; meta.at = d.at; meta.n = d.n; copies = gardees; garder();
}

async function synchro() {
  if (!nuage || !moi || choix) return;
  if (occupe) { encore = true; return; }
  occupe = true; clearTimeout(minuteur);
  try {
    if (meta.uid !== moi.uid) { meta = { uid: moi.uid, rev: null, sale: true }; garder(); }
    if (!navigator.onLine) { dire('attente'); return; }
    dire('envoi');
    const distant = await nuage.lire('etat');
    copies = distant?.copies || [];
    if (distant && distant.rev === meta.envoi) meta.rev = distant.rev;
    if (distant && distant.rev !== meta.rev) {
      const la = await lireCopie(distant.dernier), ici = appli.lire();
      const pareil = JSON.stringify([la.cfg, la.months]) === JSON.stringify([ici.cfg, ici.months]);
      if (!pareil && (meta.sale || !meta.rev)) { choix = { distant, ici: compte(ici) }; dire('choix'); return; }
      const v = version;
      if (!pareil) appliquer(la);
      Object.assign(meta, { rev: distant.rev, at: distant.at, n: distant.n, sale: version !== v }); garder();
    }
    if (!distant || meta.sale) {
      const v = version, id = jourDe(new Date());
      await envoyer(distant, { [id]: await document_(appli.lire()) }, id);
      meta.sale = version !== v; garder();
      if (meta.sale) encore = true;
    } else { meta.at = distant.at; meta.n = distant.n; garder(); }
    dire('ok');
  } catch (e) { echec(e); }
  finally { occupe = false; if (encore) { encore = false; bientot(300); } }
}
async function lireCopie(id) {
  const d = await nuage.lire(id);
  if (!d) throw Object.assign(new Error('copie absente'), { code: 'absente' });
  return ouvrir(d.z);
}
function echec(e) {
  const c = String(e?.code || '');
  if (c === 'conflit') { encore = true; return; }
  if (!navigator.onLine || /unavailable|network|deadline/.test(c) || e instanceof TypeError) dire('attente');
  else if (/permission|unauthenticated/.test(c)) dire('erreur', "Ce compte n'a pas accès à cet espace de sauvegarde.");
  else if (c === 'taille') dire('erreur', 'Tes données sont devenues trop grosses pour la sauvegarde automatique. Télécharge une sauvegarde complète.');
  else dire('erreur', `La sauvegarde n'a pas marché${c ? ' (' + c + ')' : ''}. Nouvel essai dans une minute.`);
  minuteur = setTimeout(synchro, 60000);
}
const bientot = ms => { clearTimeout(minuteur); minuteur = setTimeout(synchro, ms); };

/* Remplace les données du téléphone par une copie, après avoir mis celles du téléphone à l'abri. */
async function reprendre(id) {
  if (occupe) throw Object.assign(new Error('occupé'), { code: 'occupe' });
  occupe = true;
  try {
    const distant = await nuage.lire('etat'), la = await lireCopie(id);
    const v = version, ici = appli.lire(), ajouts = {};
    if (compte(ici)) ajouts['avant-' + Date.now()] = await document_(ici);
    const jour = jourDe(new Date());
    /* La copie du jour est remplacée par la version reprise ; l'ancienne est gardée si elle n'est pas déjà à l'abri. */
    if (jour !== id && distant.copies.some(c => c.id === jour)) { const j = await nuage.lire(jour); if (j) ajouts['avant-' + (Date.now() + 1)] = j; }
    ajouts[jour] = await document_(la);
    if (version !== v) throw Object.assign(new Error('modifié'), { code: 'occupe' });
    await envoyer(distant, ajouts, jour);
    if (version !== v) { meta.rev = null; meta.sale = true; garder(); encore = true; return; }
    appliquer(la); choix = null; meta.sale = false; garder(); dire('ok');
  } finally { occupe = false; if (encore) { encore = false; bientot(300); } }
}
/* Garde les données du téléphone, en mettant à l'abri celles du cloud. */
async function garderIci() {
  if (occupe) return;
  occupe = true;
  try {
    const distant = await nuage.lire('etat'), vieux = await nuage.lire(distant.dernier);
    const v = version, id = jourDe(new Date());
    await envoyer(distant, { ['avant-' + Date.now()]: vieux, [id]: await document_(appli.lire()) }, id);
    choix = null; meta.sale = version !== v; garder(); dire('ok');
  } finally { occupe = false; if (encore || meta.sale) { encore = false; bientot(300); } }
}

/* ---------- Affichage ---------- */
function dessiner() {
  const p = $('#nuagePuce'), b = $('#nuage');
  $('#nuageBloc').hidden = false; p.hidden = false;
  const der = meta.at && meta.uid === moi?.uid ? quand(meta.at) : '';
  p.textContent = !pret ? '' : !moi ? '☁️ Sauvegarde à activer' : etat === 'choix' ? '⚠️ Un choix à faire' : etat === 'erreur' ? '⚠️ Pas sauvegardé' : etat === 'envoi' ? '☁️ Sauvegarde…' : (meta.sale || etat === 'attente') && navigator.onLine ? '☁️ Sauvegarde…' : meta.sale || !der ? '☁️ En attente d\'internet' : `☁️ Sauvegardé ${der}`;
  if (!pret) { b.innerHTML = `<p class="mut">${navigator.onLine ? 'Chargement…' : 'La sauvegarde reprendra avec internet.'}</p>`; return; }
  if (!moi) {
    /* Ne pas redessiner le formulaire pendant que la personne écrit dedans. */
    if ($('#nuageForm')) { $('#nMsg').textContent = message; return; }
    b.innerHTML = `<p>Tes comptes sont copiés dans ton espace privé à chaque changement, dès qu\'il y a internet.</p><form id="nuageForm"><label for="nMail">E-mail</label><input id="nMail" name="username" type="email" autocomplete="username" required><label for="nPasse">Mot de passe</label><input id="nPasse" name="password" type="password" autocomplete="current-password" required><div class="acts"><button class="go" type="submit">Activer la sauvegarde</button></div><button type="button" class="mut" style="text-decoration:underline;padding:0" data-n="oubli">Mot de passe oublié ?</button><p id="nMsg" role="status">${esc(message)}</p></form>`;
    return;
  }
  if (choix) {
    b.innerHTML = `<p><b>Il y a déjà une sauvegarde dans ton cloud, différente de ce téléphone.</b></p><p>Dans le cloud : ${operations(choix.distant.n)}, ${esc(quand(choix.distant.at))}.<br>Sur ce téléphone : ${operations(choix.ici)}.</p><div class="line"><button class="btn" data-n="reprendre" data-id="${esc(choix.distant.dernier)}">Reprendre celle du cloud</button><button class="btn2" style="background:var(--bg)" data-n="garder">Garder ce téléphone</button></div><p class="mut">Celle que tu ne choisis pas est gardée dans tes copies.</p><p class="mut">${esc(message)}</p>`;
    return;
  }
  const li = (copies || []).map(c => `<div class="catl"><span style="flex:1">${esc(quand(c.at))}<br><span class="mut">${operations(c.n)}${c.id.startsWith('avant-') ? ' · gardée avant un remplacement' : ''}</span></span><button class="btn2" style="background:var(--bg)" data-n="reprendre" data-id="${esc(c.id)}">Reprendre</button></div>`).join('');
  const ouvert = b.querySelector('details')?.open;
  b.innerHTML = `<p><b>${der ? 'Dernière sauvegarde : ' + esc(der) : 'Pas encore de sauvegarde'}</b>${der ? `<br><span class="mut">${operations(meta.n || 0)}</span>` : ''}</p>${etat === 'erreur' ? `<p class="cd">${esc(message)}</p>` : etat === 'envoi' ? '<p class="mut">Sauvegarde en cours…</p>' : meta.sale || etat === 'attente' ? navigator.onLine ? '<p class="mut">Sauvegarde en cours…</p>' : '<p class="mut">En attente d\'internet. Tes comptes sont bien sur ce téléphone.</p>' : ''}<div class="line"><button class="btn" data-n="vite">Sauvegarder maintenant</button><button class="btn2" style="background:var(--bg)" data-n="sortir">Se déconnecter</button></div><p class="mut">Compte : ${esc(moi.email)}</p>${li ? `<details ${ouvert ? 'open' : ''}><summary class="mut" style="min-height:44px;padding:10px 0">Revenir à une copie (${copies.length})</summary>${li}</details>` : ''}`;
}

$('#nuage')?.addEventListener('click', async ev => {
  const b = ev.target.closest('[data-n]'); if (!b) return;
  const quoi = b.dataset.n;
  if ((quoi === 'reprendre' || quoi === 'garder' || quoi === 'sortir') && b.dataset.sure !== '1') {
    const t = b.textContent; b.dataset.sure = '1'; b.textContent = 'Sûre ?';
    setTimeout(() => { b.dataset.sure = ''; b.textContent = t; }, 4000); return;
  }
  try {
    if (quoi === 'oubli') {
      const m = $('#nMail').value.trim();
      if (!m) { message = 'Écris d\'abord ton e-mail au-dessus.'; dessiner(); return; }
      await nuage.oubli(m);
      message = 'Si cet e-mail est le bon, tu vas recevoir un lien pour choisir un nouveau mot de passe. Regarde aussi dans les indésirables.'; dessiner(); return;
    }
    if (quoi === 'sortir') { await nuage.sortir(); }
    if (quoi === 'vite') { meta.sale = true; garder(); await synchro(); }
    if (quoi === 'reprendre') { b.disabled = true; await reprendre(b.dataset.id); }
    if (quoi === 'garder') { b.disabled = true; await garderIci(); }
  } catch (e) {
    const c = String(e?.code || '');
    message = /too-many/.test(c) ? 'Trop d\'essais. Attends quelques minutes, puis réessaie.' : /network|unavailable/.test(c) || !navigator.onLine ? 'Il faut internet pour faire ça.' : `Ça n'a pas marché${c ? ' (' + c + ')' : ''}. Rien n'a été remplacé. Réessaie.`;
    if (choix || !moi) dessiner(); else if (message) dire('erreur', message);
  }
});

$('#nuage')?.addEventListener('submit', async ev => {
  ev.preventDefault();
  const b = ev.target.querySelector('[type=submit]'), p = $('#nPasse');
  b.disabled = true; message = 'Connexion…'; dessiner();
  try { await nuage.entrer($('#nMail').value.trim(), p.value); message = ''; }
  catch (e) {
    const c = String(e?.code || '');
    message = /network|unavailable/.test(c) || !navigator.onLine ? 'Il faut internet pour se connecter.' : /too-many/.test(c) ? 'Trop d\'essais. Attends quelques minutes, puis réessaie.' : /credential|password|user-not|invalid-email/.test(c) ? 'E-mail ou mot de passe incorrect.' : `La connexion n'a pas marché${c ? ' (' + c + ')' : ''}. Réessaie.`;
    p.value = ''; dessiner();
  } finally { b.disabled = false; }
});

let demarre = false;
async function demarrer() {
  if (nuage) { synchro(); return; }
  if (demarre) return;
  demarre = true; dessiner();
  try { nuage = await connecter(); } catch { dessiner(); return; } finally { demarre = false; }
  nuage.surCompte(u => { moi = u; pret = true; message = ''; choix = null; copies = null; dessiner(); if (u) synchro(); });
}

if (actif && appli) {
  $('#locNote').textContent = 'Tes données sont sur cet appareil et marchent sans internet. Active la sauvegarde automatique pour en garder une copie dans ton espace privé.';
  addEventListener('mes-comptes-change', () => {
    if (applique) return;
    version++; meta.sale = true; garder();
    if (choix) return;
    if (moi) { if (!navigator.onLine) dire('attente'); bientot(1500); }
  });
  addEventListener('online', demarrer);
  addEventListener('offline', () => { if (moi && !choix) dire('attente'); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' ? moi : meta.sale) synchro(); });
  demarrer();
}
