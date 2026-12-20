package app

import (
	"strings"
	"testing"
)

func TestWindowsUpdateScriptsCleanUpHalfExitedHostProcess(t *testing.T) {
	cases := []struct {
		name   string
		script string
	}{
		{name: "portable updater", script: buildWindowsPowerShellScript()},
		{name: "MSI updater", script: buildWindowsMSIUpdatePowerShellScript()},
	}

	required := []string{
		`function Wait-ForUpdateHostExit`,
		`$process = [System.Diagnostics.Process]::GetProcessById($ProcessId)`,
		`if ($process.HasExited)`,
		`$process.Kill()`,
		`$HostExited = Wait-ForUpdateHostExit -ProcessId $HostProcessId -TimeoutSeconds 90`,
		`if (-not $HostExited)`,
		`throw 'host process still running after 90 seconds'`,
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			for _, token := range required {
				if !strings.Contains(tc.script, token) {
					t.Fatalf("%s updater missing half-exited host handling token %q", tc.name, token)
				}
			}
			if strings.Contains(tc.script, `while (Get-Process -Id $HostProcessId -ErrorAction SilentlyContinue)`) {
				t.Fatalf("%s updater still waits on a half-exited host with Get-Process", tc.name)
			}
		})
	}
}
