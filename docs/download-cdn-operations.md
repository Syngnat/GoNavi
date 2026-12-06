# GoNavi 下载源运维

## 生产拓扑

```mermaid
flowchart LR
    CI["GitHub Actions"] --> ONIE["ONIE\n23.132.252.108:41972 SSH\ndownload.syngnat.top"]
    CI --> BERO["Bero 源站\n94.103.173.47:37167 SSH\norigin-download.syngnat.top:8443"]
    Client["GoNavi 客户端"] --> Worker["download-dispatch.syngnat.top\nCloudflare Worker"]
    Worker --> ONIE
    Worker -. "ONIE 不可用" .-> BERO
    Worker -. "ONIE 与 Bero 均不可用" .-> GH["GitHub Releases"]
```

- `download-dispatch.syngnat.top` 是 Cloudflare Worker Custom Domain，只返回候选 JSON 或 `302`，不代理大文件。
- `download.syngnat.top` 是保留给旧客户端和已发布 manifest 的公开下载域名，DNS 指向 ONIE（`23.132.252.108`）；Cloudflare 代理回源到 ONIE 的 `2096`（ONIE 的 `:443` 由 `sing-box` 占用，`:8443` 由 `deskpeer-server` 占用）。
- Bero 是第二候选，公网地址固定为 `https://origin-download.syngnat.top:8443`，经 Cloudflare 代理回源到 `94.103.173.47:8443`。
- GitHub Releases 是最后灾备源。

所有 channel、应用资产、驱动资产和 manifest 的候选顺序都固定为：**ONIE -> Bero -> GitHub**。Worker 没有区域偏置，也不依赖远程发布状态。

## Cloudflare DNS/TLS 契约

在 Cloudflare 控制台完成以下设置：

1. `download.syngnat.top` 的 A 记录指向 `23.132.252.108`，开启 Proxied/橙云；为该 hostname 建立 Origin Rule，将回源端口设为 `2096`。
2. `origin-download.syngnat.top` 的 A 记录指向 `94.103.173.47`，开启 Proxied/橙云；该 hostname 回源到 `8443`。
3. 为两个 hostname 生成覆盖对应名称的 Origin CA 证书，分别上传到：
   - ONIE：`/etc/ssl/cloudflare/download.syngnat.top.pem` 和 `.key`；
   - Bero：`/etc/ssl/cloudflare/origin-download.syngnat.top.pem` 和 `.key`。
4. SSL/TLS 使用 `Full (strict)`。不要为下载 hostname 配置 Access、浏览器挑战、验证码或会改写响应的规则。
5. 源站防火墙放行对应回源端口（ONIE `2096`，Bero `8443`）；SSH 使用 ONIE 的 `41972` 和 Bero 的 `37167`，并固定 host key。

Cloudflare 的域名、Origin Rule 和证书必须在控制台或通过 Cloudflare API 完成；代码和 CI 不会修改这些设置。

## 发布流程

1. `tools/prepare-vps-release-payload.py` 从已校验的 release 产物生成 payload、`deployment.json` 和 `SHA256SUMS`。
2. `tools/publish-edge-release.sh` 使用独立 SSH 凭据，先将 generation 上传并激活到 Bero，再同步到 ONIE 的 `/srv/gonavi-downloads/.incoming/`。
3. 节点上的 root-owned transaction 依次执行 `verify`、`promote-immutable`、`promote-mutable` 和 `finalize`。CI 不上传可执行发布逻辑，也不直接写正式目录。
4. CI 从公网验证 Bero 的 `/healthz` 和 Range；ONIE 发布成功时也执行相同验证。immutable 产物必须返回真实 `206`、正确 `Content-Range` 和数据长度，节点事务校验 SHA-256。
5. Bero 通过验证后，ONIE 故障仍会使发布运行失败（Bero 新版本保留）；Bero 故障同样使发布失败。Worker 始终返回静态三源链，不需要额外发布步骤。

Bero 上传、校验或公开验证失败，本次发布失败。ONIE 失败时 Bero 的新 generation 仍会保留，但本次运行标记失败，ONIE 可能暂时落后；需处理 CI 错误并重跑发布。上传使用 `rsync --partial`，默认最多尝试 3 次，每次间隔 15 秒，中断后从已传分片续传；仍失败才退出。旧 generation 文件由节点上的 retention helper 按磁盘预算清理。

## Worker 和客户端行为

Worker 对合法资产路径返回：

1. `onie`：`https://download.syngnat.top/...`；
2. `bero`：`https://origin-download.syngnat.top:8443/...`；
3. `github`：对应 GitHub Releases URL。

`require-current=1` 是旧客户端留下的兼容参数。对 dev immutable 应用资产，Worker 会用两端 `/healthz` 的同一 `appTag` 和 `generation` 做当前资产校验；任一节点不可用时仍可由另一节点证明当前资产，两个健康节点的 generation 不一致则 fail-closed 返回 `503`。资产不匹配仍返回 `409`，路径仍经过严格 allowlist 校验，非法路径返回 `400`。

客户端对每个候选执行状态码、Range、大小和校验检查；网络、DNS、TLS、超时或 5xx 失败会继续下一个候选。资产过期时客户端仍保留既有的 manifest 刷新语义，刷新后只重试一次。

## 节点安装

ONIE 使用 Nginx `2096` 静态站点（因 `:443` 由 `sing-box` 占用、`:8443` 由 `deskpeer-server` 占用），Bero 使用 Nginx `8443` 静态站点。安装前先把对应 Origin CA 私钥放到 root-only 目录，然后执行：

```bash
sudo deploy/download-mirror/install-edge.sh \
  onie /srv/gonavi-downloads nginx \
  deploy/download-mirror/onie-download.conf www-data

sudo deploy/download-mirror/install-edge.sh \
  bero /srv/gonavi-downloads nginx \
  deploy/download-mirror/bero-origin-download.conf www-data
```

安装器只写入 `/etc/nginx/conf.d/gonavi-download.conf`，先执行 `nginx -t`，运行中的服务 reload，未启动的服务才 enable 并启动；不会替换完整 Nginx 配置。ONIE 片段禁止占用 `80`、`443`、`2053` 和 `8443`，Bero 片段禁止占用 `80`、`443` 和 `2053`。

静态服务器要求：

- `/healthz` 返回 JSON、`Cache-Control: no-store`；
- `latest`、`latest-dev` 和 driver index 使用 no-cache/no-store；
- immutable 路径支持 HEAD、Range/206、稳定 ETag 和 `Cache-Control: public, max-age=31536000, immutable`；
- 不做 gzip/brotli 转码、HTML fallback、URL 重写或认证跳转。

## GitHub Actions 凭据

发布 action 使用以下 secrets：

- ONIE：`CDN_ONIE_SSH_HOST`（`23.132.252.108`）、`CDN_ONIE_SSH_PORT`（`41972`）、`CDN_ONIE_SSH_USER`、`CDN_ONIE_SSH_PRIVATE_KEY`、`CDN_ONIE_SSH_KNOWN_HOSTS`；
- Bero：`CDN_BERO_SSH_HOST`（`94.103.173.47`）、`CDN_BERO_SSH_PORT`（`37167`）、`CDN_BERO_SSH_USER`、`CDN_BERO_SSH_PRIVATE_KEY`、`CDN_BERO_SSH_KNOWN_HOSTS`。

repository variable `CDN_BERO_BASE_URL` 必须固定为 `https://origin-download.syngnat.top:8443`。Worker 部署只需要 `CLOUDFLARE_WORKERS_API_TOKEN` 和 `CLOUDFLARE_ACCOUNT_ID`，发布 action 不需要 Cloudflare API 凭据。

## 上线验收

1. 在 ONIE-VN-HCM 上安装证书、Nginx 配置和受限 `gonavi-cdn` 用户；用 `ssh -G ONIE-VN-HCM` 核对实际 host、port 和 key。
2. 在 Cloudflare 控制台或 API 完成两个 DNS 记录、Origin Rule（`2096`）和 `Full (strict)`，再从公网请求两个 `/healthz`。
3. 用 HEAD 和 `Range: bytes=0-1023` 验证两个公网 endpoint 的真实 `206`，确认没有挑战页或错误缓存。
4. 手动运行 `Deploy Download Dispatcher`，确认 `npm run check` 通过。
5. 运行一次 dev build 或 stable publish，确认 ONIE、Bero 得到同一 generation，随后请求 Worker 的 `format=json`，候选必须为 `onie`、`bero`、`github`。
6. 暂时阻断 ONIE，确认客户端继续 Bero；再阻断 Bero，确认最终继续 GitHub。

旧状态存储已从 Worker、发布脚本和 action 中移除。确认新 Worker 和三源公网下载连续稳定后，再在 Cloudflare 控制台删除对应旧 namespace；删除前保留一次导出或截图作为审计记录。用量告警应在 Cloudflare Notifications 中单独配置，不由下载 Worker 发送邮件。
