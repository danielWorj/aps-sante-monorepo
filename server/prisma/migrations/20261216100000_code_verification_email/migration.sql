-- Canal de secours : code de vérification envoyé à l'e-mail du compte.
ALTER TYPE "CanalCodeVerification" ADD VALUE IF NOT EXISTS 'email';
