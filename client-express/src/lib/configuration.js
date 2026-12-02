// src/lib/configuration.js — GET /auth/configuration-connexion (vérification du numéro, canaux), un seul appel partagé.
import { useEffect, useState } from 'react';
import * as api from '../services/api';

let configMemo = null;
export function useConfigurationConnexion() {
  const [config, setConfig] = useState(configMemo);
  useEffect(() => {
    if (configMemo) return undefined;
    let annule = false;
    api.configurationConnexion()
      .then((c) => { configMemo = c; if (!annule) setConfig(c); })
      .catch(() => { if (!annule) setConfig({ verification_telephone: false, canaux: ['sms'] }); });
    return () => { annule = true; };
  }, []);
  return config;
}
