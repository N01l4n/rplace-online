import React, { useState } from 'react';
import type { UserReport } from '../types';

interface ModerationModalProps {
  selectedX: number;
  selectedY: number;
  reporter: string;
  onSubmitReport: (r: UserReport) => void;
  onClose: () => void;
}

export const ModerationModal: React.FC<ModerationModalProps> = ({
  selectedX,
  selectedY,
  reporter,
  onSubmitReport,
  onClose,
}) => {
  const [targetType, setTargetType] = useState<UserReport['targetType']>('drawing');
  const [reason, setReason] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) return;
    onSubmitReport({
      id: `rep_${Date.now()}`,
      reporter: reporter || 'Guest',
      targetType,
      x: selectedX,
      y: selectedY,
      reason: reason.trim(),
      status: 'open',
      createdAt: new Date().toISOString(),
    });
    onClose();
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <strong>🛡️ Ouvrir un ticket / Signalement</strong>
          <button className="btn btn-sm" onClick={onClose}>✕</button>
        </div>
        <div className="modal-body">
          <form onSubmit={handleSubmit}>
            <div className="form-group">
              <label>Objet de votre demande</label>
              <select className="select" value={targetType} onChange={(e) => setTargetType(e.target.value as UserReport['targetType'])}>
                <option value="drawing">Dessin inapproprié</option>
                <option value="pixel">Pixel précis ({selectedX}, {selectedY})</option>
                <option value="zone">Zone / Secteur de la toile</option>
                <option value="user">Utilisateur abusif / Bot / Tchat</option>
                <option value="username">Pseudo inapproprié</option>
                <option value="delete_account">🗑️ Demande de suppression de compte (RGPD)</option>
                <option value="bug">🐞 Signaler un bug ou problème technique</option>
              </select>
            </div>

            {targetType === 'delete_account' && (
              <div style={{ marginBottom: 12, padding: 10, borderRadius: 10, background: 'rgba(239, 68, 68, 0.12)', fontSize: 12, color: 'var(--text-muted)' }}>
                Votre demande de suppression de compte (RGPD) sera transmise directement au propriétaire du site qui libérera votre adresse e-mail et supprimera votre profil.
              </div>
            )}

            <div className="form-group">
              <label>Détails de votre ticket</label>
              <textarea
                className="textarea"
                rows={4}
                required
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={
                  targetType === 'delete_account'
                    ? 'Confirmez que vous souhaitez supprimer votre compte (motif optionnel)...'
                    : 'Décrivez clairement le problème ou le comportement signalé...'
                }
              />
            </div>
            <button className="btn btn-danger" type="submit" style={{ width: '100%' }}>
              Envoyer le ticket au propriétaire
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
