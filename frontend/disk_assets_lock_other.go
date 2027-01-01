//go:build !unix && !windows

package frontend

import (
	"io"
	"os"
)

func acquireAssetDirLock(_ string) io.Closer {
	return nil
}

func removeStaleAssetDirIfUnused(dir string) {
	_ = os.RemoveAll(dir)
}
