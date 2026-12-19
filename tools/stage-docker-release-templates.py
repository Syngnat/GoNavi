#!/usr/bin/env python3
"""Stage Docker deployment templates inside Linux release tarballs.

Every Linux tar.gz already ships the desktop binary; headless server users get
the Web Server Compose template in the same archive under docker/ instead of
needing an extra release asset.  The container image itself stays on GHCR and
is pulled by Compose.
"""

from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WEB_IMAGE_REPO = "ghcr.io/syngnat/gonavi-web-server"
VERSION_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]*$")
HOST_DATA_ROOT_MARKER = "GONAVI_HOST_DATA_ROOT=/absolute/path/to/gonavi-data"
HOST_DATA_ROOT_BUNDLE = "GONAVI_HOST_DATA_ROOT=/opt/gonavi/data"
WEB_IMAGE_MARKER = f"GONAVI_WEB_IMAGE={WEB_IMAGE_REPO}:latest"

README_TEMPLATE = """# GoNavi 无头服务器部署说明

本目录位于 GoNavi Linux `tar.gz` 安装包内，提供 Docker Compose 部署模板；同包根目录还附带纯 Go 无头 Web Server 二进制（`gonavi-web-server-linux-arm64` / `gonavi-web-server-linux-amd64`），**不装 Docker 也能直接运行**。
Linux 包内的桌面二进制 `gonavi-build-linux-*` 是 GUI 构建（需要 GTK3 / WebKitGTK），无头服务器不要运行它。

- GoNavi 版本：`@VERSION@`
- 预构建镜像：`@IMAGE@`（GHCR，支持 `linux/amd64` 与 `linux/arm64`）
- 镜像不包含在压缩包内，`docker compose` 会按需拉取。

## 方式一：直接运行纯 Go 无头二进制（无需 Docker）

在解压后的 GoNavi Linux 根目录中执行：

```bash
chmod +x gonavi-web-server-linux-arm64   # AMD64 用 gonavi-web-server-linux-amd64
GONAVI_DATA_ROOT=/var/lib/gonavi \
GONAVI_WEB_PASSWORD='至少6位强密码' \
./gonavi-web-server-linux-arm64 web-server --addr 127.0.0.1:34116
```

- 未设置密码时，首次初始化链接打印在启动输出中。
- 健康检查：`curl http://127.0.0.1:34116/__gonavi/healthz`。
- 远程访问推荐 SSH 隧道：`ssh -L 34116:127.0.0.1:34116 <用户>@<服务器IP>`，再打开 `http://127.0.0.1:34116`。

## 方式二：Docker Compose

在解压后的 GoNavi Linux 目录的 `docker/` 子目录中执行：

```bash
cd docker
# 1. 准备持久化数据目录（容器以 UID 10001 运行，需要写权限）
sudo mkdir -p /opt/gonavi/data
sudo chown -R 10001:10001 /opt/gonavi/data

# 2. 生成配置并修改（至少确认数据目录与管理员密码）
cp .env.example .env
# 编辑 .env：设置 GONAVI_WEB_PASSWORD（至少 6 位）；
# 留空时首次初始化链接会打印在 docker logs gonavi-web-server 中。

# 3. 启动（Docker Compose v2）
docker compose up -d

# 旧版 docker-compose v1 可改用：docker-compose up -d
```

- 镜像无法直接拉取时，可在联网机器按目标服务器架构执行：
  `docker pull --platform linux/arm64 @IMAGE@`（AMD64 服务器改为 `linux/amd64`），再 `docker save -o gonavi-web.tar @IMAGE@`，拷贝到服务器后 `docker load -i gonavi-web.tar`。

## 访问与常用操作

- 本机访问：`http://127.0.0.1:34116`（默认只监听 `127.0.0.1`）
- 远程推荐 SSH 隧道：`ssh -L 34116:127.0.0.1:34116 <用户>@<服务器IP>`，再在本机浏览器打开 `http://127.0.0.1:34116`
- 首次登录：`admin`；若未设置 `GONAVI_WEB_PASSWORD`，从 `docker logs gonavi-web-server` 输出的 `/setup?setup=...` 链接初始化
- 健康检查：`curl http://127.0.0.1:34116/__gonavi/healthz`
- 修改端口 / 监听 IP：编辑 `.env` 中的 `GONAVI_WEB_HTTP_PORT` / `GONAVI_WEB_BIND_IP`，再执行 `docker compose up -d --force-recreate`
  - `GONAVI_WEB_BIND_IP=127.0.0.1`：仅本机（推荐，配合 SSH 隧道或 HTTPS 反向代理）
  - `GONAVI_WEB_BIND_IP=0.0.0.0`：监听所有网卡（需自行放行防火墙；公网请务必前置 HTTPS 反向代理）
- 修改密码等环境变量后，同样需要 `docker compose up -d --force-recreate`（`docker restart` 不会重载 `.env`）
- 数据：`GONAVI_HOST_DATA_ROOT` 下的 `connections.json`、`daily_secrets.json`、`web_auth.json`（及可选 `drivers/`）；备份该目录即可
- 升级：把 `.env` 中 `GONAVI_WEB_IMAGE` 改为新版本 tag（例如 `ghcr.io/syngnat/gonavi-web-server:1.2.8`），再执行 `docker compose up -d`
- 停止 / 删除：`docker compose down`（宿主机数据目录保留）

## 说明

- 本目录与源码仓库根目录的 `docker-compose.web-server.yml` + `docker.web-server.env.example` 同源；包内改名为默认文件名 `docker-compose.yml` 与 `.env.example`，因此 `docker compose up -d` 可直接识别。
- Linux `tar.gz` 根目录下的 `LICENSE` 与 `NOTICE` 同时适用于本目录的 Web Server 镜像（镜像内也包含法务文件）。
- Podman 用户可用 `podman compose`；SELinux 环境给数据目录加 `:Z` 挂载标签。
- 更多配置项见 `.env.example` 注释。
"""


class StageError(RuntimeError):
    pass


def normalize_version(raw: str) -> str:
    version = raw.strip()
    if version.startswith("v"):
        if len(version) > 1 and version[1].isdigit():
            version = version[1:]
        else:
            raise StageError(f"invalid release version: {raw!r}")
    if not version or ".." in version or not VERSION_PATTERN.fullmatch(version):
        raise StageError(f"invalid release version: {raw!r}")
    return version


def image_tag_for_version(version: str) -> str:
    return "dev-latest" if version.startswith("dev-") else version


def replace_once(text: str, old: str, new: str, label: str) -> str:
    count = text.count(old)
    if count != 1:
        raise StageError(
            f"{label}: expected exactly one occurrence of {old!r}, found {count}"
        )
    return text.replace(old, new, 1)


def read_required_text(path: Path) -> str:
    if not path.is_file():
        raise StageError(f"required source file not found: {path}")
    return path.read_text(encoding="utf-8")


def stage_docker_templates(
    source_root: Path, version: str, output_dir: Path
) -> list[Path]:
    normalized = normalize_version(version)
    image = f"{WEB_IMAGE_REPO}:{image_tag_for_version(normalized)}"
    compose = read_required_text(source_root / "docker-compose.web-server.yml")
    env_example = read_required_text(source_root / "docker.web-server.env.example")
    env_example = replace_once(
        env_example,
        HOST_DATA_ROOT_MARKER,
        HOST_DATA_ROOT_BUNDLE,
        "docker.web-server.env.example",
    )
    env_example = replace_once(
        env_example,
        WEB_IMAGE_MARKER,
        f"GONAVI_WEB_IMAGE={image}",
        "docker.web-server.env.example",
    )
    readme = README_TEMPLATE.replace("@VERSION@", normalized).replace("@IMAGE@", image)
    files = {
        "docker-compose.yml": compose,
        ".env.example": env_example,
        "README.md": readme,
    }
    output_dir.mkdir(parents=True, exist_ok=True)
    written: list[Path] = []
    for name, content in files.items():
        path = output_dir / name
        path.write_text(content, encoding="utf-8", newline="\n")
        written.append(path)
    return written


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Stage GoNavi Docker deployment templates for Linux archives"
    )
    parser.add_argument(
        "--version",
        required=True,
        help="Release version, for example 1.2.7 or dev-5cc234f",
    )
    parser.add_argument(
        "--output-dir",
        required=True,
        type=Path,
        help="Directory inside the Linux package (for example docker)",
    )
    parser.add_argument(
        "--source-root",
        type=Path,
        default=ROOT,
        help="Repository root containing compose/env templates",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    try:
        written = stage_docker_templates(
            args.source_root.resolve(),
            args.version,
            args.output_dir.resolve(),
        )
    except StageError as error:
        print(f"error: {error}", file=sys.stderr)
        return 1
    print(f"staged {len(written)} Docker template files in {args.output_dir}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
