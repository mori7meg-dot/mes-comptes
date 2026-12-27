/* Lien avec Firebase (connexion par e-mail et mot de passe + espace privé).
   Ces réglages sont publics par nature : ce sont les règles Firestore et le mot de passe qui protègent les données.
   Avec CONFIG = null, la sauvegarde automatique est éteinte et invisible. */
const CONFIG = {
  apiKey: 'AIzaSyBthFNkbNPrJ4wfZaTuNltp5aHzKTncwbk',
  authDomain: 'mes-comptes-b43ca.firebaseapp.com',
  projectId: 'mes-comptes-b43ca',
  appId: '1:1052938093646:web:3a1351ffe355de8c416f1f'
};
const SDK = 'https://www.gstatic.com/firebasejs/13.5.1/';

export const actif = !!CONFIG;

export async function connecter() {
  const [A, U, F] = await Promise.all([
    import(SDK + 'firebase-app.js'), import(SDK + 'firebase-auth.js'), import(SDK + 'firebase-firestore-lite.js')
  ]);
  const app = A.initializeApp(CONFIG), auth = U.getAuth(app), db = F.getFirestore(app);
  auth.languageCode = 'fr';
  const ref = id => F.doc(db, 'comptes', auth.currentUser.uid, 'copies', id);
  return {
    surCompte: f => U.onAuthStateChanged(auth, u => f(u ? { uid: u.uid, email: u.email } : null)),
    entrer: (email, passe) => U.signInWithEmailAndPassword(auth, email, passe),
    oubli: email => U.sendPasswordResetEmail(auth, email),
    sortir: () => U.signOut(auth),
    lire: async id => { const s = await F.getDoc(ref(id)); return s.exists() ? s.data() : null; },
    /* Écrit tout ou rien, et seulement si personne n'a écrit entre-temps. */
    ecrire: (revAttendue, docs, aEffacer) => F.runTransaction(db, async t => {
      const s = await t.get(ref('etat'));
      if ((s.exists() ? s.data().rev : null) !== revAttendue) throw Object.assign(new Error('conflit'), { code: 'conflit' });
      for (const id in docs) t.set(ref(id), docs[id]);
      for (const id of aEffacer) t.delete(ref(id));
    })
  };
}
