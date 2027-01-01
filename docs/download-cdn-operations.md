# GoNavi 下载源运维

## 生产拓扑

```mermaid
flowchart LR
    CI["GitHub Actions"] --> ALIYUN["阿里云深圳直连节点\nhttps://47.112.134.33:8443"]
    CI --> BERO["Bero 源站\n94.103.173.47:37167 SSH\norigin-download.syngnat.top:8443"]
    Client["GoNavi 客户端"] --> Worker["download-dispatch.syngnat.top\nCloudflare Worker"]
    Worker --> ALIYUN
    Worker -. "阿里云不可用" .-> BERO
    Worker -. "镜像均不可用" .-> GH["GitHub Releases"]
```

- `download-dispatch.syngnat.top` 是 Cloudflare Worker Custom Domain，只返回候选 JSON 或 `302`，不代理大文件。
- 阿里云深圳（`aliyun`）是国内首选直连镜像源（200 Mbps 峰值带宽、不限流量），不绑定域名（免备案），公网地址固定为 `https://47.112.134.33:8443`（不占用 `:443`；`:80` 仅用于 Let's Encrypt HTTP-01 IP SAN 证书续期与 308 跳转 HTTPS）。
- Bero（`bero`）是海外备用源站，公网地址固定为 `https://origin-download.syngnat.top:8443`，经 Cloudflare 代理回源到 `94.103.173.47:8443`（`:443` 由 `sing-box` 占用）。
- GitHub Releases 是最后灾备源。

所有 channel、应用资产、驱动资产和 manifest 的默认候选顺序都固定为：**Aliyun -> Bero -> GitHub**。客户端同时支持按测速自动择优或手动切换首选下载源。Worker 没有区域偏置，也不依赖远程发布状态。

## 证书与 Cloudflare DNS/TLS 契约

### 阿里云深圳（纯 IP SAN HTTPS）

1. 阿里云节点不绑定域名、无需 ICP 备案，直接使用 Let's Encrypt `shortlived` profile（6 天有效期）为公网 IP `47.112.134.33` 签发公开可信 IP SAN 证书（Certbot 5.4+ webroot 模式），由 `snap.certbot.renew.timer` 自动续期并触发 `--deploy-hook "systemctl reload nginx"`。
2. 禁止自签名证书、禁止关闭 TLS 校验、禁止通过明文 HTTP 分发安装包或驱动。
3. 安全组需放行 TCP `80`（仅 ACME 验证与 308 跳转）和 `8443`（HTTPS 下载）；Nginx 禁止占用 `:443`。

### Bero（Cloudflare Proxied）

在 Cloudflare 控制台完成以下设置：

1. `origin-download.syngnat.top` 的 A 记录指向 `94.103.173.47`，开启 Proxied/橙云；该 hostname 回源到 `8443`。
2. 为 `origin-download.syngnat.top` 生成覆盖对应名称的 Origin CA 证书，上传到 Bero：`/etc/ssl/cloudflare/origin-download.syngnat.top.pem` 和 `.key`。
3. SSL/TLS 使用 `Full (strict)`。不要为下载 hostname 配置 Access、浏览器挑战、验证码或会改写响应的规则。
4. 源站防火墙放行回源端口（Bero `8443`）；SSH 使用 Bero 的 `37167`，并固定 host key。

Cloudflare 的域名、Origin Rule 和证书必须在控制台或通过 Cloudflare API 完成；代码和 CI 不会修改这些设置。

## 发布流程

1. `tools/prepare-vps-release-payload.py` 从已校验的 release 产物生成 payload、`deployment.json` 和 `SHA256SUMS`。
2. `tools/publish-edge-release.sh` 先用独立 SSH 凭据将 generation 推送到 Bero 的 `/srv/gonavi-downloads/.incoming/`，执行 `verify`、`promote-immutable`、公网 Range 校验、`promote-mutable`、`finalize` 和 `/healthz` 验收。
3. Bero 激活就绪后，CI 仅向阿里云深圳上传轻量元数据（`deployment.json`、`SHA256SUMS` 与可变 manifest JSON），由节点上仓库安装的 `/usr/local/libexec/gonavi-edge-pull` 在本地按 SHA-256 复用已有资产，并对缺失文件以 8 路并发 Range HTTPS 从 Bero 拉取并校验 SHA-256（避免跨国单流 SSH 上传限速超时）。
4. 节点上的 root-owned transaction 依次执行 `verify`、`promote-immutable`、`promote-mutable` 和 `finalize`。CI 不上传可执行发布逻辑，也不直接写正式目录。
5. CI 从公网验证各节点的 `/healthz` 和 Range，并核对阿里云与 Bero 的 driver tag 一致。任一节点失败，本次发布均返回失败，避免客户端落到旧代际。
6. Worker 始终返回静态三源链，不需要额外发布步骤。

上传使用 `rsync --partial`，默认最多尝试 3 次，每次间隔 15 秒，中断后从已传分片续传；仍失败才退出。旧 generation 文件由节点上的 retention helper 按磁盘预算清理（默认上限 Aliyun 24 GB、Bero 32 GB，至少保留 2 GB 空闲）。

## Worker 和客户端行为

Worker 对合法资产路径返回：

1. `aliyun`：`https://47.112.134.33:8443/...`；
2. `bero`：`https://origin-download.syngnat.top:8443/...`；
3. `github`：对应 GitHub Releases URL。

`require-current=1` 是旧客户端留下的兼容参数。对 dev immutable 应用资产，Worker 会并发校验各节点 `/healthz` 的 `appTag` 和 `generation`；单节点不可达时可由另一健康节点证明当前发布，节点间结论冲突或全部不可达则 fail-closed 返回 `503`。资产不匹配仍返回 `409`，路径仍经过严格 allowlist 校验，非法路径返回 `400`。

客户端对每个候选执行状态码、Range、大小和校验检查；网络、DNS、TLS、超时或 5xx 失败会继续下一个候选。资产过期时客户端仍保留既有的 manifest 刷新语义，刷新后只重试一次。

## 节点安装

阿里云深圳使用 Nginx `:8443` 静态站点（不占用 `:443`）与 `:80` ACME 验证。先通过 Certbot 申请 IP SAN 证书，再执行：

```bash
sudo deploy/download-mirror/install-edge.sh \
  aliyun /srv/gonavi-downloads nginx \
  deploy/download-mirror/aliyun-ip-download.conf www-data
```

Bero 使用 Nginx `8443` 静态站点（因 `:443` 由 `sing-box` 占用）。安装前先把 Origin CA 私钥放到 root-only 目录，然后执行：

```bash
sudo deploy/download-mirror/install-edge.sh \
  bero /srv/gonavi-downloads nginx \
  deploy/download-mirror/bero-origin-download.conf www-data
```

安装器只写入 `/etc/nginx/conf.d/gonavi-download.conf`，先执行 `nginx -t`，运行中的服务 reload，未启动的服务才 enable 并启动；不会替换完整 Nginx 配置。Bero 片段禁止占用 `80`、`443` 和 `2053`；Aliyun 片段禁止占用 `443` 和 `2053`，且 `:80` 仅用于 ACME HTTP-01 验证与 308 跳转。

静态服务器要求：

- `/healthz` 返回 JSON、`Cache-Control: no-store`；
- `latest`、`latest-dev` 和 driver index 使用 no-cache/no-store；
- immutable 路径支持 HEAD、Range/206、稳定 ETag 和 `Cache-Control: public, max-age=31536000, immutable`；
- 不做 gzip/brotli 转码、HTML fallback、URL 重写或认证跳转。

## GitHub Actions 凭据

发布 action 使用以下 secrets：

- Aliyun：`CDN_ALIYUN_SSH_HOST`（`47.112.134.33`）、`CDN_ALIYUN_SSH_PORT`、`CDN_ALIYUN_SSH_USER`（`gonavi-cdn`）、`CDN_ALIYUN_SSH_PRIVATE_KEY`、`CDN_ALIYUN_SSH_KNOWN_HOSTS`。
- Bero：`CDN_BERO_SSH_HOST`（`94.103.173.47`）、`CDN_BERO_SSH_PORT`（`37167`）、`CDN_BERO_SSH_USER`、`CDN_BERO_SSH_PRIVATE_KEY`、`CDN_BERO_SSH_KNOWN_HOSTS`。

repository variable `CDN_BERO_BASE_URL` 必须固定为 `https://origin-download.syngnat.top:8443`。Worker 部署只需要 `CLOUDFLARE_WORKERS_API_TOKEN` 和 `CLOUDFLARE_ACCOUNT_ID`，发布 action 不需要 Cloudflare API 凭据。

## 上线验收

1. 在阿里云深圳确认 Let's Encrypt IP SAN 证书、`certbot renew --dry-run`、Nginx 配置（`:80` / `:8443`，不占用 `:443`）和受限 `gonavi-cdn` 用户正常。
2. 从公网以严格 TLS 请求 `https://47.112.134.33:8443/healthz` 与 `https://origin-download.syngnat.top:8443/healthz`。
3. 用 HEAD 和 `Range: bytes=0-1023` 验证公网 endpoint 的真实 `206`，确认没有挑战页或错误缓存。
4. 运行 `Deploy Download Dispatcher`，确认 `npm run check` 通过。
5. 运行一次 dev build 或 stable publish，确认 Bero 与阿里云深圳均发布成功，随后请求 Worker 的 `format=json`，候选必须为 `aliyun`、`bero`、`github`。
6. 暂时阻断阿里云节点，确认客户端自动回退 Bero 与 GitHub。
