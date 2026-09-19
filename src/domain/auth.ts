export type AuthPlatform = 'ios' | 'android' | 'web' | 'unknown';

export type DeviceInfo = {
  platform: AuthPlatform;
  deviceName?: string;
};

export type AuthUser = {
  id: string;
  email: string;
  displayName: string;
};

export type AuthResult = {
  user: AuthUser;
  accessToken: string;
  refreshToken: string;
  accessTokenExpiresIn: number;
};

export type AuthContext = {
  userId: string;
  sessionId: string;
};
