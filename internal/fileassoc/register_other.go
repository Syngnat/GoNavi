//go:build !windows

package fileassoc

// Register is a no-op outside Windows; macOS uses Info.plist CFBundleDocumentTypes.
func Register(string) (bool, error) {
	return false, nil
}
