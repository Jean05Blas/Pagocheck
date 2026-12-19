import admin from 'firebase-admin';

export interface VerifiedFirebaseUser {
  uid: string;
  email: string | null;
  email_verified: boolean;
  name: string | null;
  sign_in_provider: string;
}

export interface FirebaseTokenVerifier {
  verifyIdToken(idToken: string): Promise<VerifiedFirebaseUser>;
}

const FIREBASE_AUTH_APP_NAME = 'pagoalert-auth';

export class FirebaseAdminTokenVerifier implements FirebaseTokenVerifier {
  private authApp: admin.app.App;
  private hasCredential = false;

  constructor(options: { serviceAccountJson?: string; projectId: string }) {
    const existing = admin.apps.find((a) => a?.name === FIREBASE_AUTH_APP_NAME);
    if (existing) {
      this.authApp = existing;
      this.hasCredential = Boolean(existing.options.credential);
      return;
    }

    if (options.serviceAccountJson) {
      try {
        const parsed = JSON.parse(options.serviceAccountJson) as admin.ServiceAccount;
        this.authApp = admin.initializeApp(
          { credential: admin.credential.cert(parsed), projectId: options.projectId },
          FIREBASE_AUTH_APP_NAME
        );
        this.hasCredential = true;
        return;
      } catch {
        // Fall through to projectId-only init (verifyIdToken uses public JWKS)
      }
    }

    this.authApp = admin.initializeApp(
      { projectId: options.projectId },
      FIREBASE_AUTH_APP_NAME
    );
    this.hasCredential = false;
  }

  async verifyIdToken(idToken: string): Promise<VerifiedFirebaseUser> {
    // Only request checkRevoked=true when a Service Account credential is configured;
    // otherwise getUser(uid) fails without OAuth2 credentials.
    const decoded = await this.authApp.auth().verifyIdToken(idToken, this.hasCredential);
    const provider =
      decoded.firebase && typeof decoded.firebase.sign_in_provider === 'string'
        ? decoded.firebase.sign_in_provider
        : 'firebase';

    return {
      uid: decoded.uid,
      email: decoded.email ? decoded.email.toLowerCase() : null,
      email_verified: Boolean(decoded.email_verified),
      name: typeof decoded.name === 'string' ? decoded.name : null,
      sign_in_provider: provider
    };
  }
}
