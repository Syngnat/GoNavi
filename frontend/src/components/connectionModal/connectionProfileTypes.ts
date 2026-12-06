export interface ConnectionModalProfileMode {
  connectionId: string;
  connectionName: string;
  profileId?: string;
  profileName?: string;
  createdAt?: number;
  cloneSecretsFromProfileId?: string;
}
