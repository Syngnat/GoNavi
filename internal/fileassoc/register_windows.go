//go:build windows

package fileassoc

import (
	"errors"
	"io"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

const (
	shcneAssocChanged = 0x08000000
	shcnfIDList       = 0x0000
)

// Register registers GoNavi as a handler for .sql files for the current user
// and notifies Explorer when any registry entry was added or updated.
func Register(exePath string) (bool, error) {
	changed, err := register(windowsRegistry{}, exePath)
	if changed && err == nil {
		notifyShellAssocChanged()
	}
	return changed, err
}

// Unregister removes GoNavi's per-user .sql file association entries from HKCU
// and notifies Explorer when any registry entry was removed.
func Unregister() (bool, error) {
	changed, err := unregister(windowsRegistry{})
	if changed && err == nil {
		notifyShellAssocChanged()
	}
	return changed, err
}

func notifyShellAssocChanged() {
	proc := windows.NewLazySystemDLL("shell32.dll").NewProc("SHChangeNotify")
	_, _, _ = proc.Call(shcneAssocChanged, shcnfIDList, 0, 0)
}

type windowsRegistry struct{}

func (windowsRegistry) Get(path, name string) (string, bool) {
	key, err := registry.OpenKey(registry.CURRENT_USER, path, registry.QUERY_VALUE)
	if err != nil {
		return "", false
	}
	defer key.Close()
	value, _, err := key.GetStringValue(name)
	return value, err == nil
}

func (windowsRegistry) Set(path, name, value string) error {
	key, _, err := registry.CreateKey(registry.CURRENT_USER, path, registry.SET_VALUE)
	if err != nil {
		return err
	}
	defer key.Close()
	return key.SetStringValue(name, value)
}

func (windowsRegistry) DeleteValue(path, name string) (bool, error) {
	key, err := registry.OpenKey(registry.CURRENT_USER, path, registry.SET_VALUE)
	if err != nil {
		if errors.Is(err, registry.ErrNotExist) {
			return false, nil
		}
		return false, err
	}
	defer key.Close()
	if err := key.DeleteValue(name); err != nil {
		if errors.Is(err, registry.ErrNotExist) {
			return false, nil
		}
		return false, err
	}
	return true, nil
}

func (windowsRegistry) DeleteTree(path string) (bool, error) {
	return deleteKeyTree(registry.CURRENT_USER, path)
}

func deleteKeyTree(root registry.Key, path string) (bool, error) {
	key, err := registry.OpenKey(root, path, registry.ENUMERATE_SUB_KEYS)
	if err != nil {
		if errors.Is(err, registry.ErrNotExist) {
			return false, nil
		}
		return false, err
	}
	subKeys, readErr := key.ReadSubKeyNames(-1)
	_ = key.Close()
	if readErr != nil && !errors.Is(readErr, io.EOF) {
		return false, readErr
	}
	for _, subKey := range subKeys {
		if _, err := deleteKeyTree(root, path+`\`+subKey); err != nil {
			return false, err
		}
	}
	if err := registry.DeleteKey(root, path); err != nil {
		if errors.Is(err, registry.ErrNotExist) {
			return false, nil
		}
		return false, err
	}
	return true, nil
}
