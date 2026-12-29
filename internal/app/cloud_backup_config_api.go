package app

import (
	"errors"
	"fmt"
	"strings"

	"GoNavi-Wails/internal/cloudbackup"
)

func (a *App) cloudBackupView(config CloudBackupConfig) CloudBackupConfig {
	config = normalizeCloudBackupConfig(config)
	return config
}

func (a *App) CloudBackupGetConfig() (CloudBackupConfig, error) {
	config, err := a.loadCloudBackupConfig()
	if err != nil {
		return CloudBackupConfig{}, err
	}
	secrets, err := a.loadCloudBackupSecrets()
	if err != nil {
		return CloudBackupConfig{}, err
	}
	config.HasWebDAVCredential = cloudBackupHasWebDAVCredential(secrets)
	config.HasS3Credential = cloudBackupHasS3Credential(secrets)
	config.HasEncryptionKey = strings.TrimSpace(secrets.EncryptionPassword) != ""
	config.WebDAVUsernameHint = strings.TrimSpace(secrets.WebDAVUsername)
	config.S3AccessKeyHint = maskCloudBackupAccessKey(secrets.S3AccessKey)
	return a.cloudBackupView(config), nil
}

// CloudBackupRevealSecret returns a single saved cloud backup secret from the OS
// keyring on explicit user request (eye-toggle reveal), while keeping
// CloudBackupGetConfig and persisted cloud_backup.json free of plaintext secrets.
func (a *App) CloudBackupRevealSecret(field string) (string, error) {
	if a != nil && a.webRuntime {
		return "", errors.New("cloud backup secret reveal is not available in web runtime")
	}
	trimmedField := strings.TrimSpace(field)
	var (
		secrets cloudBackupSecrets
		err     error
		value   string
	)
	switch trimmedField {
	case "webdavUsername", "webdavPassword":
		secrets, err = a.loadCloudBackupRemoteSecrets(CloudBackupProviderWebDAV)
		if err != nil {
			return "", err
		}
		if trimmedField == "webdavUsername" {
			value = strings.TrimSpace(secrets.WebDAVUsername)
		} else {
			value = secrets.WebDAVPassword
		}
	case "s3AccessKey", "s3SecretKey":
		secrets, err = a.loadCloudBackupRemoteSecrets(CloudBackupProviderS3)
		if err != nil {
			return "", err
		}
		if trimmedField == "s3AccessKey" {
			value = strings.TrimSpace(secrets.S3AccessKey)
		} else {
			value = secrets.S3SecretKey
		}
	case "encryptionPassword":
		secrets, err = a.loadCloudBackupEncryptionSecret()
		if err != nil {
			return "", err
		}
		value = secrets.EncryptionPassword
	default:
		return "", fmt.Errorf("unsupported cloud backup secret field: %s", trimmedField)
	}
	if strings.TrimSpace(value) == "" {
		return "", fmt.Errorf("cloud backup secret %s is not stored", trimmedField)
	}
	return value, nil
}

func maskCloudBackupAccessKey(accessKey string) string {
	trimmed := strings.TrimSpace(accessKey)
	if trimmed == "" {
		return ""
	}
	runes := []rune(trimmed)
	if len(runes) <= 4 {
		return strings.Repeat("•", len(runes))
	}
	if len(runes) <= 8 {
		return string(runes[:2]) + "••••" + string(runes[len(runes)-2:])
	}
	return string(runes[:4]) + "••••" + string(runes[len(runes)-4:])
}

func cloudBackupHasWebDAVCredential(secrets cloudBackupSecrets) bool {
	return strings.TrimSpace(secrets.WebDAVUsername) != "" && strings.TrimSpace(secrets.WebDAVPassword) != ""
}

func cloudBackupHasS3Credential(secrets cloudBackupSecrets) bool {
	return strings.TrimSpace(secrets.S3AccessKey) != "" && strings.TrimSpace(secrets.S3SecretKey) != ""
}

func cloudBackupHasProviderCredential(provider string, secrets cloudBackupSecrets) bool {
	if provider == CloudBackupProviderS3 {
		return cloudBackupHasS3Credential(secrets)
	}
	return cloudBackupHasWebDAVCredential(secrets)
}

func clearCloudBackupWebDAVState(config *CloudBackupConfig) {
	config.WebDAVLastSyncAt = ""
	config.WebDAVLastSyncSuccess = false
	config.WebDAVLastSyncError = ""
	config.WebDAVRemoteAvailable = false
	config.WebDAVRemoteUpdatedAt = ""
}

func clearCloudBackupS3State(config *CloudBackupConfig) {
	config.S3LastSyncAt = ""
	config.S3LastSyncSuccess = false
	config.S3LastSyncError = ""
	config.S3RemoteAvailable = false
	config.S3RemoteUpdatedAt = ""
}

func applyCloudBackupConfigInput(previous CloudBackupConfig, input CloudBackupConfigInput) CloudBackupConfig {
	previous = normalizeCloudBackupConfig(previous)
	config := previous
	config.Enabled = input.Enabled
	config.Provider = input.Provider
	config.WebDAVEndpoint = input.WebDAVEndpoint
	config.WebDAVFilePath = input.WebDAVFilePath
	config.S3Endpoint = input.S3Endpoint
	config.S3Bucket = input.S3Bucket
	config.S3Region = input.S3Region
	config.S3ObjectKey = input.S3ObjectKey
	if strings.TrimSpace(input.S3AddressingStyle) != "" {
		config.S3AddressingStyle = input.S3AddressingStyle
	}
	if strings.TrimSpace(input.ProxyMode) != "" {
		config.ProxyMode = input.ProxyMode
	}
	config.AllowInsecureHTTP = input.AllowInsecureHTTP
	config.Schedule = input.Schedule
	if input.BackupCategories != nil {
		config.BackupCategories = append([]string(nil), input.BackupCategories...)
	}
	config = normalizeCloudBackupConfig(config)
	if previous.WebDAVEndpoint != config.WebDAVEndpoint || previous.WebDAVFilePath != config.WebDAVFilePath {
		clearCloudBackupWebDAVState(&config)
	}
	if previous.S3Endpoint != config.S3Endpoint || previous.S3Bucket != config.S3Bucket || previous.S3Region != config.S3Region || previous.S3ObjectKey != config.S3ObjectKey {
		clearCloudBackupS3State(&config)
	}
	return config
}

func (a *App) SaveCloudBackupConfig(input CloudBackupConfigInput) (CloudBackupConfig, error) {
	a.cloudBackupSecretMu.Lock()
	previousConfig, err := a.loadCloudBackupConfig()
	if err != nil {
		a.cloudBackupSecretMu.Unlock()
		return CloudBackupConfig{}, err
	}
	config := applyCloudBackupConfigInput(previousConfig, input)
	secrets, legacyLoaded, err := a.loadCloudBackupSecretsWithLegacyFlag()
	if err != nil {
		a.cloudBackupSecretMu.Unlock()
		return CloudBackupConfig{}, err
	}
	previousSecrets := secrets
	secrets = applyCloudBackupSecretInput(secrets, input)
	if len(config.BackupCategories) == 0 {
		a.cloudBackupSecretMu.Unlock()
		return CloudBackupConfig{}, errors.New("select at least one cloud backup category")
	}
	if config.Enabled {
		if err := a.secretStore.HealthCheck(); err != nil {
			a.cloudBackupSecretMu.Unlock()
			return CloudBackupConfig{}, fmt.Errorf("OS keyring unavailable: %w", err)
		}
		if !cloudBackupHasProviderCredential(config.Provider, secrets) {
			a.cloudBackupSecretMu.Unlock()
			return CloudBackupConfig{}, errors.New("cloud backup remote credentials are required")
		}
		if strings.TrimSpace(secrets.EncryptionPassword) == "" {
			a.cloudBackupSecretMu.Unlock()
			return CloudBackupConfig{}, errors.New("cloud backup encryption password is required")
		}
		if _, err := cloudbackup.ValidateRemoteConfig(cloudBackupRemoteConfigFromApp(config)); err != nil {
			a.cloudBackupSecretMu.Unlock()
			return CloudBackupConfig{}, err
		}
	}
	secretsChanged := secrets != previousSecrets
	if secretsChanged || legacyLoaded {
		if err := a.saveCloudBackupSecretsUnlocked(secrets); err != nil {
			a.cloudBackupSecretMu.Unlock()
			return CloudBackupConfig{}, err
		}
	}
	if _, err := a.updateCloudBackupState(func(current *CloudBackupConfig) error {
		*current = applyCloudBackupConfigInput(*current, input)
		return nil
	}); err != nil {
		if secretsChanged || legacyLoaded {
			if rollbackErr := a.saveCloudBackupSecretsUnlocked(previousSecrets); rollbackErr != nil {
				a.cloudBackupSecretMu.Unlock()
				return CloudBackupConfig{}, fmt.Errorf("save cloud backup configuration failed: %w (secret rollback failed: %v)", err, rollbackErr)
			}
		}
		a.cloudBackupSecretMu.Unlock()
		return CloudBackupConfig{}, err
	}
	a.clearCloudBackupRuntimeCaches()
	if !config.Enabled || input.ClearEncryptionKey || secrets.EncryptionPassword != previousSecrets.EncryptionPassword {
		cloudbackup.ClearDerivedKeyCache()
	}
	a.cloudBackupSecretMu.Unlock()

	a.restartCloudBackupScheduler()
	current, err := a.CloudBackupGetConfig()
	if err != nil {
		return CloudBackupConfig{}, err
	}
	// Saving settings must not wait for a remote request. Immediate schedules
	// are handled by the existing asynchronous dirty-state sync path.
	a.markCloudBackupDirty()
	return current, nil
}

func applyCloudBackupSecretInput(secrets cloudBackupSecrets, input CloudBackupConfigInput) cloudBackupSecrets {
	if input.ClearRemoteSecret || input.ClearWebDAVCredential {
		secrets.WebDAVUsername, secrets.WebDAVPassword = "", ""
	}
	if input.ClearRemoteSecret || input.ClearS3Credential {
		secrets.S3AccessKey, secrets.S3SecretKey = "", ""
	}
	if input.ClearEncryptionKey {
		secrets.EncryptionPassword = ""
	}
	if strings.TrimSpace(input.WebDAVUsername) != "" {
		secrets.WebDAVUsername = strings.TrimSpace(input.WebDAVUsername)
	}
	if strings.TrimSpace(input.WebDAVPassword) != "" {
		secrets.WebDAVPassword = input.WebDAVPassword
	}
	if strings.TrimSpace(input.S3AccessKey) != "" {
		secrets.S3AccessKey = strings.TrimSpace(input.S3AccessKey)
	}
	if strings.TrimSpace(input.S3SecretKey) != "" {
		secrets.S3SecretKey = input.S3SecretKey
	}
	if strings.TrimSpace(input.EncryptionPassword) != "" {
		secrets.EncryptionPassword = input.EncryptionPassword
	}
	return secrets
}
