//go:build wails3

package main

const (
	productionSingleInstanceID = "com.gonavi.desktop"
	devChannelSingleInstanceID = "com.gonavi.desktop.dev"
)

type singleInstancePolicy struct {
	Enabled  bool
	UniqueID string
}

// resolveSingleInstancePolicy keeps local development builds isolated from the
// installed app while still enforcing a single desktop instance for dev-channel
// release builds.
func resolveSingleInstancePolicy(localDevRuntime, isDevChannel bool) singleInstancePolicy {
	if localDevRuntime {
		return singleInstancePolicy{}
	}
	if isDevChannel {
		return singleInstancePolicy{Enabled: true, UniqueID: devChannelSingleInstanceID}
	}
	return singleInstancePolicy{Enabled: true, UniqueID: productionSingleInstanceID}
}
