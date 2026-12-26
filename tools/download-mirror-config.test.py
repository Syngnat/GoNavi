#!/usr/bin/env python3

from __future__ import annotations

import json
import re
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parent.parent


class DownloadMirrorConfigTest(unittest.TestCase):
    def test_bero_uses_public_tls_8443_without_claiming_sing_box_ports(self) -> None:
        config = (ROOT / "deploy/download-mirror/bero-origin-download.conf").read_text(encoding="utf-8")

        self.assertIn("server_name origin-download.syngnat.top", config)
        self.assertIn("listen 8443 ssl;", config)
        self.assertIn("listen [::]:8443 ssl;", config)
        self.assertNotIn("listen 80", config)
        self.assertNotIn("listen 443", config)
        self.assertNotIn("listen 2053", config)
        self.assertIn("ssl_certificate /etc/ssl/cloudflare/origin-download.syngnat.top.pem;", config)
        self.assertIn("ssl_certificate_key /etc/ssl/cloudflare/origin-download.syngnat.top.key;", config)
        self.assertIn("root /srv/gonavi-downloads", config)
        self.assertFalse((ROOT / "deploy/download-mirror/onie-download.conf").exists())
        self.assertFalse((ROOT / "deploy/download-mirror/cst-download.conf").exists())

    def test_aliyun_uses_public_ip_tls_8443_and_acme_80_without_claiming_443(self) -> None:
        config = (ROOT / "deploy/download-mirror/aliyun-ip-download.conf").read_text(encoding="utf-8")

        self.assertIn("server_name 47.112.134.33;", config)
        self.assertIn("listen 80 default_server;", config)
        self.assertIn("/.well-known/acme-challenge/", config)
        self.assertIn("return 308 https://47.112.134.33:8443$request_uri;", config)
        self.assertIn("listen 8443 ssl http2 default_server;", config)
        self.assertIn("listen [::]:8443 ssl http2 default_server;", config)
        self.assertNotIn("listen 443", config)
        self.assertNotIn("listen [::]:443", config)
        self.assertNotIn("listen 2053", config)
        self.assertIn("ssl_certificate /etc/letsencrypt/live/47.112.134.33/fullchain.pem;", config)
        self.assertIn("ssl_certificate_key /etc/letsencrypt/live/47.112.134.33/privkey.pem;", config)
        self.assertIn("root /srv/gonavi-downloads", config)

    def test_installer_accepts_only_static_nginx_origins(self) -> None:
        installer = (ROOT / "deploy/download-mirror/install-edge.sh").read_text(encoding="utf-8")

        self.assertIn("aliyun:nginx|bero:nginx", installer)
        self.assertIn("Aliyun must use the Nginx static-site configuration", installer)
        self.assertIn("Bero must use the Nginx static-site configuration", installer)
        self.assertIn("Nginx config must declare server_name", installer)
        self.assertIn("Nginx config for Aliyun must listen on 8443 with TLS", installer)
        self.assertIn("Nginx config for Aliyun must expose ACME HTTP-01 challenge path", installer)
        self.assertIn("Nginx config for Aliyun must not claim ports 443 or 2053", installer)
        self.assertIn("Nginx config must listen on 8443 with TLS", installer)
        self.assertIn("Nginx config must not claim ports 80, 443, or 2053", installer)
        self.assertIn("nginx -t", installer)
        self.assertIn("systemctl is-active --quiet nginx", installer)
        self.assertIn("systemctl enable --now nginx", installer)
        self.assertLess(installer.index("nginx -t"), installer.index("systemctl enable --now nginx"))
        self.assertNotIn("caddy", installer.lower())
        self.assertNotIn("dmit", installer.lower())
        self.assertNotIn("cst", installer.lower())
        self.assertNotIn("onie", installer.lower())
        self.assertIn("/usr/local/libexec/gonavi-edge-transaction", installer)
        self.assertIn("/usr/local/libexec/gonavi-edge-pull", installer)
        self.assertIn("NOPASSWD: GONAVI_EDGE_CONTROL", installer)

    def test_publication_uses_aliyun_and_bero_with_no_cloudflare_control_plane(self) -> None:
        action = (ROOT / ".github/actions/publish-vps-mirror/action.yml").read_text(encoding="utf-8")
        publication = (ROOT / "tools/publish-edge-release.sh").read_text(encoding="utf-8")
        stable_workflow = (ROOT / ".github/workflows/publish-release.yml").read_text(encoding="utf-8")
        # dev 渠道的发布阶段已拆到 dev-publish.yml（构建可被取消，发布不可）。
        # 镜像发布配置现在写在那里，dev 渠道的断言要看两个文件的合并结果。
        dev_workflow = "\n".join(
            (ROOT / path).read_text(encoding="utf-8")
            for path in (".github/workflows/dev-build.yml", ".github/workflows/dev-publish.yml")
        )

        self.assertIn("aliyun-ssh-host", action)
        self.assertIn("aliyun-max-bytes", action)
        self.assertIn("EDGE_ALIYUN_HOST", action)
        self.assertIn("https://47.112.134.33:8443", action)
        self.assertIn("CDN_ALIYUN_SSH_HOST", stable_workflow)
        self.assertIn("CDN_ALIYUN_SSH_HOST", dev_workflow)
        self.assertIn("bero-ssh-host", action)
        self.assertIn("bero-max-bytes", action)
        self.assertIn("EDGE_BERO_HOST", action)
        self.assertIn("CDN_BERO_SSH_HOST", stable_workflow)
        self.assertIn("CDN_BERO_SSH_HOST", dev_workflow)
        self.assertIn("CDN_BERO_BASE_URL", stable_workflow)
        self.assertIn("CDN_BERO_BASE_URL", dev_workflow)
        self.assertIn("publish_prepared_edges", publication)
        self.assertIn("stage_node aliyun", publication)
        self.assertIn("stage_node bero", publication)
        self.assertIn("aliyun SSH host must be 47.112.134.33", publication)
        self.assertIn("https://47.112.134.33:8443", publication)
        self.assertIn("Bero origin SSH host must be 94.103.173.47", publication)
        self.assertIn("Bero origin SSH port must be 37167", publication)
        self.assertIn("https://origin-download.syngnat.top:8443", publication)
        self.assertNotIn("onie", action.lower())
        self.assertNotIn("onie", publication.lower())
        self.assertNotIn("cdn_onie", stable_workflow.lower())
        self.assertNotIn("cdn_onie", dev_workflow.lower())
        self.assertNotIn("onie-ssh", stable_workflow.lower())
        self.assertNotIn("onie-ssh", dev_workflow.lower())
        self.assertNotIn("cst", action.lower())
        self.assertNotIn("cst", publication.lower())
        self.assertNotIn("cdn_cst", stable_workflow.lower())
        self.assertNotIn("cdn_cst", dev_workflow.lower())
        self.assertNotIn("cst-ssh", stable_workflow.lower())
        self.assertNotIn("cst-ssh", dev_workflow.lower())
        self.assertNotIn("dmit", action.lower())
        self.assertNotIn("dmit", publication.lower())
        self.assertNotIn("dmit", stable_workflow.lower())
        self.assertNotIn("dmit", dev_workflow.lower())
        self.assertNotIn("cloudflare", action.lower())
        self.assertNotIn("cloudflare", publication.lower())
        self.assertNotIn("routing_state", publication.lower())
        self.assertNotIn("kv", publication.lower())
        self.assertIn("PUB_THROUGHPUT_WARN_MBPS", publication)
        self.assertIn("::warning::Edge {node} throughput", publication)
        self.assertIn("--min-free-bytes", publication)
        self.assertIn('PUB_PREPARE_COMMAND_TIMEOUT_SECONDS="${PUB_PREPARE_COMMAND_TIMEOUT_SECONDS:-600}"', publication)
        self.assertIn('PUB_SSH_CONTROL_PERSIST_SECONDS="${PUB_SSH_CONTROL_PERSIST_SECONDS:-300}"', publication)
        self.assertIn("ssh_control_path()", publication)
        self.assertIn("ControlMaster=auto", publication)
        self.assertIn("stop_ssh_control_master aliyun", publication)
        self.assertIn("stop_ssh_control_master bero", publication)
        self.assertNotIn("PUB_KV_REQUEST_TIMEOUT_SECONDS", publication)
        self.assertNotIn("CLOUDFLARE_KV_API_TOKEN", stable_workflow)
        self.assertNotIn("CLOUDFLARE_KV_API_TOKEN", dev_workflow)
        self.assertNotIn("ROUTING_STATE_KV_ID", stable_workflow)
        self.assertNotIn("ROUTING_STATE_KV_ID", dev_workflow)
        self.assertIn('echo "[${node}] uploading payload"', publication)
        self.assertIn("/usr/local/libexec/gonavi-edge-pull", publication)
        self.assertIn('echo "[${node}] verifying immutable Range"', publication)

    def test_edge_disk_budgets_match_action_defaults_and_headroom(self) -> None:
        action = (ROOT / ".github/actions/publish-vps-mirror/action.yml").read_text(encoding="utf-8")
        publication = (ROOT / "tools/publish-edge-release.sh").read_text(encoding="utf-8")

        aliyun_action = re.search(r"aliyun-max-bytes:\s*\{[^}]*default:\s*'(\d+)'", action)
        bero_action = re.search(r"bero-max-bytes:\s*\{[^}]*default:\s*'(\d+)'", action)
        aliyun_script = re.search(r'EDGE_ALIYUN_MAX_BYTES="\$\{EDGE_ALIYUN_MAX_BYTES:-(\d+)\}"', publication)
        bero_script = re.search(r'EDGE_BERO_MAX_BYTES="\$\{EDGE_BERO_MAX_BYTES:-(\d+)\}"', publication)

        self.assertIsNotNone(aliyun_action)
        self.assertIsNotNone(bero_action)
        self.assertIsNotNone(aliyun_script)
        self.assertIsNotNone(bero_script)
        assert aliyun_action and bero_action and aliyun_script and bero_script

        aliyun_bytes = int(aliyun_action.group(1))
        bero_bytes = int(bero_action.group(1))
        self.assertEqual(aliyun_bytes, int(aliyun_script.group(1)))
        self.assertEqual(bero_bytes, int(bero_script.group(1)))
        # Retained releases across stable + dev already reached 16.13 GB on Bero in Dec 2026.
        # Keep Aliyun within its 40 GB disk (30.9 GB usable minus staging + 2 GB reserve) and give Bero 32 GB+.
        self.assertGreaterEqual(aliyun_bytes, 24_000_000_000)
        self.assertLessEqual(aliyun_bytes, 25_000_000_000)
        self.assertGreaterEqual(bero_bytes, 32_000_000_000)

    def test_dispatcher_deploy_has_no_kv_binding_or_cron(self) -> None:
        config = json.loads((ROOT / "deploy/download-dispatcher/wrangler.jsonc").read_text(encoding="utf-8"))
        dispatcher = (ROOT / "deploy/download-dispatcher/src/core.ts").read_text(encoding="utf-8")
        index = (ROOT / "deploy/download-dispatcher/src/index.ts").read_text(encoding="utf-8")
        deploy_workflow = (ROOT / ".github/workflows/deploy-download-dispatcher.yml").read_text(encoding="utf-8")

        self.assertEqual(config["routes"], [{"pattern": "download-dispatch.syngnat.top", "custom_domain": True}])
        self.assertNotIn("kv_namespaces", config)
        self.assertNotIn("triggers", config)
        self.assertNotIn("ROUTING_STATE", dispatcher)
        self.assertNotIn("scheduled", index)
        self.assertNotIn("wrangler.production.jsonc", deploy_workflow)
        self.assertNotIn("Apply production bindings", deploy_workflow)
        self.assertIn("--config wrangler.jsonc", deploy_workflow)


if __name__ == "__main__":
    unittest.main()
