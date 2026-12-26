import React, { useEffect, useState } from 'react';
import { backendService } from '../services/supabase';
import { checkRateLimit, computeSignupPow } from '../utils/securityShield';

interface AuthModalProps {
  onClose: () => void;
  onOpenLegal?: () => void;
  onAuthSuccess: (isNewSignup?: boolean) => void;
  registrationsOpen: boolean;
}

function getPasswordStrength(pw: string): { score: number; label: string; color: string } {
  let score = 0;
  if (pw.length >= 8) score++;
  if (pw.length >= 12) score++;
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) score++;
  if (/[0-9]/.test(pw)) score++;
  if (/[^a-zA-Z0-9]/.test(pw)) score++;
  if (score <= 1) return { score: 20, label: 'Faible / Weak', color: '#ef4444' };
  if (score === 2) return { score: 45, label: 'Moyen / Fair', color: '#f59e0b' };
  if (score === 3) return { score: 75, label: 'Fort / Strong', color: '#10b981' };
  return { score: 100, label: 'Excellent', color: '#06b6d4' };
}

export const AuthModal: React.FC<AuthModalProps> = ({ onClose, onOpenLegal, onAuthSuccess, registrationsOpen }) => {
  const [mode, setMode] = useState<'login' | 'register' | 'reset'>('login');
  const [deviceLocked, setDeviceLocked] = useState(false);
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [emailLocale, setEmailLocale] = useState<'fr' | 'en'>('fr');
  const [acceptedRules, setAcceptedRules] = useState(false);
  const [honeypot, setHoneypot] = useState('');
  const [openedAt] = useState(() => Date.now());
  const [captchaInput, setCaptchaInput] = useState('');
  const [captchaPair] = useState(() => ({
    a: 3 + Math.floor(Math.random() * 6),
    b: 2 + Math.floor(Math.random() * 6),
  }));
  const [createdInfo, setCreatedInfo] = useState<{ email: string; username: string; mailSent: boolean } | null>(null);
  const [resendStatus, setResendStatus] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    backendService.isDeviceLockedToAccount().then((locked) => {
      setDeviceLocked(locked);
      if (locked) setMode('login');
    });
  }, []);

  const pwStrength = getPasswordStrength(password);
  const usernameValid = /^[a-zA-Z0-9_]{3,24}$/.test(username.trim());

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setStatusMsg(null);

    if (mode === 'reset') {
      setBusy(true);
      const res = await backendService.resetPassword(email);
      setBusy(false);
      if (res.ok) {
        setStatusMsg('Lien de réinitialisation envoyé si un compte correspond à cet e-mail.');
      } else {
        setErrorMsg(res.error || 'Impossible de demander la réinitialisation.');
      }
      return;
    }

    if (mode === 'register') {
      if (honeypot.trim() !== '') {
        setErrorMsg('Soumission automatisée bloquée.');
        return;
      }
      if (Date.now() - openedAt < 1200) {
        setErrorMsg('Merci de patienter une seconde avant de valider.');
        return;
      }
      const rl = checkRateLimit('auth_signup', 4, 60_000);
      if (!rl.allowed) {
        setErrorMsg(`Trop de tentatives. Patientez ${rl.retryAfterSec}s.`);
        return;
      }
      if (deviceLocked) {
        setErrorMsg('Un compte est déjà lié à cet appareil. Connectez vous.');
        return;
      }
      if (!registrationsOpen) {
        setErrorMsg('Les nouvelles inscriptions sont temporairement fermées.');
        return;
      }
      if (!usernameValid) {
        setErrorMsg('Pseudo invalide : 3 à 24 caractères (lettres, chiffres, _).');
        return;
      }
      if (password !== confirmPassword) {
        setErrorMsg('Les mots de passe ne correspondent pas.');
        return;
      }
      if (!acceptedRules) {
        setErrorMsg('Vous devez accepter le règlement communautaire.');
        return;
      }
      if (Number(captchaInput) !== captchaPair.a + captchaPair.b) {
        setErrorMsg('Vérification anti bot incorrecte. Vérifiez le calcul.');
        return;
      }
      setBusy(true);
      await computeSignupPow(`${email}:${username}:${openedAt}`);
      const res = await backendService.signUp(email, password, username, emailLocale);
      setBusy(false);
      if (!res.ok) {
        setErrorMsg(res.error || 'Échec de la création du compte.');
        return;
      }
      onAuthSuccess(true);
      setCreatedInfo({
        email: email.trim().toLowerCase(),
        username: username.trim(),
        mailSent: Boolean(res.verificationEmailSent),
      });
      return;
    }

    const rlLogin = checkRateLimit('auth_login', 6, 60_000);
    if (!rlLogin.allowed) {
      setErrorMsg(`Trop de tentatives de connexion. Patientez ${rlLogin.retryAfterSec}s.`);
      return;
    }

    setBusy(true);
    const res = await backendService.signIn(email, password);
    setBusy(false);
    if (!res.ok) {
      setErrorMsg(res.error || 'E-mail ou mot de passe incorrect.');
      return;
    }
    onAuthSuccess(false);
    onClose();
  };

  if (createdInfo) {
    return (
      <div className="modal-backdrop" onClick={onClose}>
        <div className="modal-card" onClick={(e) => e.stopPropagation()}>
          <div className="modal-header">
            <strong>✅ Compte créé / Account Created</strong>
            <button className="btn btn-sm" onClick={onClose}>✕</button>
          </div>
          <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 12, fontSize: 13, lineHeight: 1.5 }}>
            <div className="stat-card" style={{ borderColor: 'rgba(16, 185, 129, 0.45)' }}>
              <div style={{ fontWeight: 800, fontSize: 14, color: '#34d399', marginBottom: 6 }}>
                🇫🇷 Bienvenue {createdInfo.username} !
              </div>
              <p style={{ color: 'var(--text-muted)' }}>
                Votre compte <strong>{createdInfo.username}</strong> a été créé avec l'adresse <strong>{createdInfo.email}</strong>.
                {createdInfo.mailSent
                  ? ' Un e-mail officiel de confirmation et de sécurité vient de vous être envoyé (pensez à vérifier vos spams).'
                  : ' Votre compte est actif et prêt sur la toile.'}
              </p>
              <p style={{ color: 'var(--text-muted)', marginTop: 6, fontSize: 12 }}>
                Si vous n'êtes pas à l'origine de cette inscription, ignorez l'e-mail reçu ou utilisez la réinitialisation du mot de passe pour sécuriser votre adresse.
              </p>
            </div>

            <div className="stat-card">
              <div style={{ fontWeight: 800, fontSize: 14, color: '#38bdf8', marginBottom: 6 }}>
                🇬🇧 Welcome {createdInfo.username}!
              </div>
              <p style={{ color: 'var(--text-muted)' }}>
                Your account <strong>{createdInfo.username}</strong> has been created with <strong>{createdInfo.email}</strong>.
                {createdInfo.mailSent
                  ? ' An official verification and security email has just been sent to your inbox (check spam if needed).'
                  : ' Your account is now active on the canvas.'}
              </p>
              <p style={{ color: 'var(--text-muted)', marginTop: 6, fontSize: 12 }}>
                Wasn't you? Simply ignore the verification email or request a password reset to secure your address.
              </p>
            </div>

            {resendStatus && <div style={{ fontSize: 12, color: '#34d399' }}>{resendStatus}</div>}

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                className="btn btn-sm"
                onClick={async () => {
                  const r = await backendService.resendVerificationEmail(emailLocale);
                  setResendStatus(r.ok ? 'E-mail renvoyé / Verification email resent!' : (r.error || 'Erreur'));
                }}
              >
                📧 Renvoyer l'e-mail / Resend
              </button>
              <button className="btn btn-primary" style={{ flex: 1 }} onClick={onClose}>
                🎨 Accéder à la toile / Enter Canvas
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <strong>
            {mode === 'login' ? 'Connexion / Sign In' : mode === 'register' ? 'Créer un compte / Register' : 'Mot de passe oublié / Reset'}
          </strong>
          <button className="btn btn-sm" onClick={onClose}>✕</button>
        </div>
        <div className="modal-body">
          <div style={{ display: 'flex', gap: 8, marginBottom: 14, flexWrap: 'wrap' }}>
            <button type="button" className={`btn btn-sm ${mode === 'login' ? 'btn-primary' : ''}`} onClick={() => setMode('login')}>
              Connexion
            </button>
            {!deviceLocked && (
              <button type="button" className={`btn btn-sm ${mode === 'register' ? 'btn-primary' : ''}`} onClick={() => setMode('register')}>
                Créer un compte
              </button>
            )}
            <button type="button" className={`btn btn-sm ${mode === 'reset' ? 'btn-primary' : ''}`} onClick={() => setMode('reset')}>
              Mot de passe oublié
            </button>
          </div>

          {deviceLocked && (
            <div style={{ marginBottom: 12, padding: 10, borderRadius: 10, background: 'rgba(255,69,0,0.12)', fontSize: 12 }}>
              Cet appareil est déjà lié à un compte joueur. Connectez vous pour continuer (multicompte désactivé).
            </div>
          )}

          <form onSubmit={handleSubmit}>
            <input
              type="text"
              tabIndex={-1}
              autoComplete="off"
              aria-hidden="true"
              value={honeypot}
              onChange={(e) => setHoneypot(e.target.value)}
              style={{ position: 'absolute', left: '-9999px', opacity: 0, pointerEvents: 'none' }}
            />

            <div className="form-group">
              <label>Adresse e-mail / Email address</label>
              <input className="input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="vous@exemple.com" />
            </div>

            {mode === 'register' && (
              <div className="form-group">
                <label style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>Pseudo unique (3 à 24 car., lettres/chiffres/_)</span>
                  {username.length > 0 && (
                    <span style={{ color: usernameValid ? '#34d399' : '#f87171' }}>
                      {usernameValid ? '✓ Valide' : 'Format invalide'}
                    </span>
                  )}
                </label>
                <input className="input" type="text" required maxLength={24} value={username} onChange={(e) => setUsername(e.target.value)} placeholder="PixelArtist" />
              </div>
            )}

            {mode !== 'reset' && (
              <div className="form-group">
                <label style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>Mot de passe (8 car. min)</span>
                  {mode === 'register' && password.length > 0 && (
                    <span style={{ color: pwStrength.color }}>{pwStrength.label}</span>
                  )}
                </label>
                <input className="input" type="password" required value={password} onChange={(e) => setPassword(e.target.value)} />
                {mode === 'register' && password.length > 0 && (
                  <div style={{ height: 5, borderRadius: 4, background: 'var(--border)', overflow: 'hidden', marginTop: 4 }}>
                    <div style={{ width: `${pwStrength.score}%`, height: '100%', background: pwStrength.color, transition: 'width 0.2s ease' }} />
                  </div>
                )}
              </div>
            )}

            {mode === 'register' && (
              <>
                <div className="form-group">
                  <label>Confirmer le mot de passe / Confirm password</label>
                  <input className="input" type="password" required value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} />
                </div>

                <div className="grid-2">
                  <div className="form-group">
                    <label>Calcul anti bot : {captchaPair.a} + {captchaPair.b} = ?</label>
                    <input className="input" type="number" required value={captchaInput} onChange={(e) => setCaptchaInput(e.target.value)} />
                  </div>
                  <div className="form-group">
                    <label>Langue de l'e-mail / Email language</label>
                    <select className="select" value={emailLocale} onChange={(e) => setEmailLocale(e.target.value as 'fr' | 'en')}>
                      <option value="fr">🇫🇷 Français</option>
                      <option value="en">🇬🇧 English</option>
                    </select>
                  </div>
                </div>

                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, marginBottom: 12 }}>
                  <input type="checkbox" checked={acceptedRules} onChange={(e) => setAcceptedRules(e.target.checked)} />
                  J'accepte le règlement (1 compte par personne, 1 pixel / 60 s, un e-mail de confirmation sera envoyé).
                </label>
              </>
            )}

            {errorMsg && <div style={{ color: '#f87171', fontSize: 12.5, marginBottom: 10 }}>{errorMsg}</div>}
            {statusMsg && <div style={{ color: '#34d399', fontSize: 12.5, marginBottom: 10 }}>{statusMsg}</div>}

            <button className="btn btn-primary" style={{ width: '100%' }} disabled={busy} type="submit">
              {busy ? 'Traitement...' : mode === 'login' ? 'Se connecter / Sign In' : mode === 'register' ? 'Créer mon compte / Create Account' : 'Envoyer le lien / Send Reset Email'}
            </button>
          </form>

          {onOpenLegal && (
            <div style={{ marginTop: 12, textAlign: 'center' }}>
              <button
                type="button"
                onClick={onOpenLegal}
                style={{ background: 'none', border: 'none', color: 'var(--text-muted)', fontSize: 12, textDecoration: 'underline', cursor: 'pointer' }}
              >
                Mentions légales, confidentialité et fonctionnement
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
