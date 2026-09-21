export type ExternalIdentityProvider = 'google';

export type VerifiedExternalIdentity = {
  provider: ExternalIdentityProvider;
  subject: string;
  email: string;
  displayName?: string;
  emailAuthoritative: boolean;
};
