import { getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  browserLocalPersistence,
  browserSessionPersistence,
  createUserWithEmailAndPassword,
  getAuth,
  GoogleAuthProvider,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type Auth,
} from 'firebase/auth';

export interface FirebasePublicConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId: string;
}

export interface FirebaseAuthOutcome {
  idToken: string;
  email: string | null;
  displayName: string | null;
}

let cachedApp: FirebaseApp | null = null;
let cachedConfigKey = '';

export function getFallbackEnvFirebaseConfig(): FirebasePublicConfig | null {
  const apiKey = import.meta.env.VITE_FIREBASE_API_KEY?.trim();
  const authDomain = import.meta.env.VITE_FIREBASE_AUTH_DOMAIN?.trim();
  const projectId = import.meta.env.VITE_FIREBASE_PROJECT_ID?.trim();
  const appId = import.meta.env.VITE_FIREBASE_APP_ID?.trim();
  if (!apiKey || !authDomain || !projectId || !appId) {
    return null;
  }
  return {
    apiKey,
    authDomain,
    projectId,
    storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET?.trim() || undefined,
    messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID?.trim() || undefined,
    appId,
  };
}

function getFirebaseAuth(config: FirebasePublicConfig): Auth {
  const key = `${config.projectId}:${config.appId}`;
  if (!cachedApp || cachedConfigKey !== key) {
    const existing = getApps().find((a) => a.name === '[DEFAULT]');
    cachedApp = existing ?? initializeApp(config);
    cachedConfigKey = key;
  }
  const auth = getAuth(cachedApp);
  auth.languageCode = 'es';
  return auth;
}

export function mapFirebaseErrorToSpanish(err: unknown): string {
  const code =
    err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code) : '';

  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Correo o contraseña incorrectos. Verifica tus datos e intenta nuevamente.';
    case 'auth/email-already-in-use':
      return 'Este correo ya está registrado. Cambia a "Ingresar" para entrar con tu cuenta.';
    case 'auth/weak-password':
      return 'La contraseña debe tener al menos 6 caracteres.';
    case 'auth/invalid-email':
      return 'Ingresa un correo electrónico válido.';
    case 'auth/too-many-requests':
      return 'Demasiados intentos seguidos. Espera unos minutos antes de volver a intentar.';
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return 'Cerraste la ventana de Google antes de completar el ingreso.';
    case 'auth/popup-blocked':
      return 'Tu navegador bloqueó la ventana de Google. Permite ventanas emergentes e intenta de nuevo.';
    case 'auth/operation-not-allowed':
    case 'auth/configuration-not-found':
      return 'Este método de acceso aún se está habilitando en el servidor. Intenta con otro método o avisa a soporte.';
    case 'auth/unauthorized-domain':
      return 'Este dominio aún no está autorizado para el acceso con Google.';
    case 'auth/network-request-failed':
      return 'No pudimos conectar. Revisa tu internet e intenta otra vez.';
    default:
      return err instanceof Error && err.message
        ? 'No pudimos completar el acceso. Intenta nuevamente en unos segundos.'
        : 'No pudimos completar el acceso.';
  }
}

async function applyPersistence(auth: Auth, rememberMe: boolean): Promise<void> {
  await setPersistence(auth, rememberMe ? browserLocalPersistence : browserSessionPersistence);
}

export async function firebaseSignInEmail(
  config: FirebasePublicConfig,
  email: string,
  password: string,
  rememberMe: boolean,
): Promise<FirebaseAuthOutcome> {
  const auth = getFirebaseAuth(config);
  await applyPersistence(auth, rememberMe);
  const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
  const idToken = await cred.user.getIdToken(true);
  return {
    idToken,
    email: cred.user.email,
    displayName: cred.user.displayName,
  };
}

export async function firebaseRegisterEmail(
  config: FirebasePublicConfig,
  email: string,
  password: string,
  rememberMe: boolean,
): Promise<FirebaseAuthOutcome> {
  const auth = getFirebaseAuth(config);
  await applyPersistence(auth, rememberMe);
  const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
  const idToken = await cred.user.getIdToken(true);
  return {
    idToken,
    email: cred.user.email,
    displayName: cred.user.displayName,
  };
}

export async function firebaseSignInGoogle(
  config: FirebasePublicConfig,
  rememberMe: boolean,
): Promise<FirebaseAuthOutcome> {
  const auth = getFirebaseAuth(config);
  await applyPersistence(auth, rememberMe);
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const cred = await signInWithPopup(auth, provider);
  const idToken = await cred.user.getIdToken(true);
  return {
    idToken,
    email: cred.user.email,
    displayName: cred.user.displayName,
  };
}

export async function firebaseSendPasswordReset(
  config: FirebasePublicConfig,
  email: string,
): Promise<void> {
  const auth = getFirebaseAuth(config);
  await sendPasswordResetEmail(auth, email.trim());
}

export async function firebaseSignOutSafe(config?: FirebasePublicConfig | null): Promise<void> {
  try {
    const app = config ? undefined : getApps()[0];
    if (!config && !app) return;
    const auth = config ? getFirebaseAuth(config) : getAuth(app);
    await signOut(auth);
  } catch {
    // Ignore sign-out cleanup errors
  }
}
