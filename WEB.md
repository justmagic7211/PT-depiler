# PT-depiler Web

这个分支可以在 NAS 的 8080 端口运行 Vue/Vuetify 页面。Node 处理管理员登录，后台 Chromium 运行 PT-depiler 扩展，二者通过本机 `ptd-host` 通信。站点请求、Cookie 与配置由同一个专用浏览器配置文件管理。日常使用只需打开 Web 页面。

界面参考了 [MoviePilot 的玻璃设计](https://github.com/jxxghp/MoviePilot-Frontend/blob/v3/DESIGN.md)。山湖壁纸随 Web 程序打包，站点图标来自扩展自身。手机底栏可切换搜索、我的数据、站点管理；下载器、CookieCloud 和备份恢复位于「更多」。

## NAS 安装

需要支持 Linux 容器的 Docker Engine 和 Docker Compose v2。首次构建要联网获取 Chromium、锁定的 Node/Rust 依赖和配套的 ptd-cli 提交。请先确认 8080 端口可用。

```sh
git clone --branch feature/web-bridge https://github.com/justmagic7211/PT-depiler.git
cd PT-depiler
(umask 077 && test ! -e .env && printf 'PTD_ADMIN_PASSWORD=%s\n' "$(openssl rand -hex 24)" > .env)
docker compose up --build -d
docker compose ps
```

首次安装生成的管理员密码保存在本机 `.env`。打开 **http://NAS-IP:8080**，使用这个密码登录。首次加载时等待页面显示“扩展已连接”。如果启动失败，运行 `docker compose logs --tail=80`。Compose 的健康状态检查 HTTP 服务；登录后的连接状态会实际调用扩展。

### 首次搜索

1. 在“站点”选择内置的站点并启用搜索。站点目录来自当前扩展版本。在 Web 端可以启停站点及搜索。
2. 按该站点的认证方式配置。使用 **API Key、Token 或 Passkey** 的站点会显示上游定义的字段与填写提示。例如，选择 **M-Team** 后将站点签发的 API Key 填入 **Token** 并保存，搜索时扩展会将它放入 `x-api-key` 请求头。已保存的值不会回显，下次编辑留空会保留原值。使用 **Cookie** 的站点则录入 `name=value; name2=value2`。手动导入按站点的内置 HTTPS 主机写入会话 Cookie，浏览器会话结束后可能需要重新导入。
3. 如果已有 CookieCloud，可在对应页面填写 **HTTPS** 服务地址、UUID 和解密密码，保存后执行同步。同步读取兼容上游 OpenSSL/AES 格式的 `cookie_data` 并导入已配置域名的有效 Cookie。该功能通过按钮按需拉取。导入后 Web 只返回条数。
4. 在搜索页输入关键词，可选站点并查看每个站点的结果数量和状态。如果站点提示凭据过期，请在站点管理中更新对应的密钥或 Cookie。

| 站点 | Web 页面字段 | 从哪里获取搜索凭据 |
| --- | --- | --- |
| Piggo（猪猪） | 存取令牌 | 在站点的「个人中心 → 存取令牌」新建令牌，将令牌原文填入。 |
| HDArea（高清视界） | API Key | 在站点的「控制面板 → 安全设定 → API Key 存取令牌管理」新建密钥，勾选 `read` 权限。 |
| M-Team（馒头） | Token | 在站点的「控制台 → 实验室」获取存取令牌。 |

### 查看账号数据

「我的数据」优先读取扩展已保存的上传量、下载量、分享率、做种数和更新时间。打开页面不会自动请求真实站点。点击单站的刷新按钮，或选择「刷新全部」，才会请求在线且已启用统计的站点。某站刷新失败时仍显示上次成功的数据和对应时间。

### 配置下载器并发送种子

1. 在「下载器」选择 qBittorrent 或 Transmission，输入名称、Web 服务地址和客户端凭据，启用并保存。地址要能从 Node 服务所在机器访问。Docker 用户可填同一网络的服务名或 NAS 的局域网地址；容器内的 `localhost` 指向容器自身。
2. 在「聚合搜索」找到条目，点击「发送到下载器」，选定客户端后点击「发送种子」。关闭下载器的自动开始开关后，任务以暂停状态添加。列表只显示已启用且允许当前站点的下载器。
3. 每次搜索每站最多展示 200 条结果。发送入口属于当前登录会话，有效期最长 10 分钟，失效后重新搜索。仅支持站点适配器能取得的种子文件，单文件上限为 8 MiB。若响应超时，先查看下载器的任务列表再决定是否重试。
4. 服务遵守站点下载间隔。设置了站点上传限速时，qBittorrent 会在创建任务时应用限速；Web 版会在添加任务前提示 Transmission 用户改用 qBittorrent 或原扩展。

### 站点配置备份与恢复

「备份恢复」导出一个 JSON 文件，内容为站点 ID、搜索开关和离线状态。文件不包含 Cookie、API Key、CookieCloud 密码或下载器登录信息。选择文件后可预览新增、更新和不变的站点数，点击「确认合并恢复」才写入。原有的其他站点与密钥保留。在新机器恢复后，缺必填密钥的站点暂缓启用搜索，到站点管理补填后再启用；Cookie 登录的站点需重新导入 Cookie。

### 数据、端口与反向代理

Compose 使用名为 `profile` 的卷保存 Chromium 配置。更新时在同一项目目录运行 `git pull --ff-only`、`docker compose up --build -d`。普通 `docker compose down` 保留数据卷，`down -v` 会将其删除。备份卷前先停止容器。CookieCloud 密码保存在扩展的本地存储，备份卷也包含站点凭据。

HTTP 适合可信局域网。跨网络使用时，请在反向代理启用 HTTPS，并在 `.env` 增加 `PTD_PUBLIC_ORIGIN=https://你的域名`。本机反向代理还可设置 `PTD_LISTEN_IP=127.0.0.1`。按上述命令重建或重启服务后，用新的公开地址登录。会话有效期 8 小时，服务重启需要重新登录。

容器以普通用户运行。Chromium 使用虚拟显示器和进程沙箱。宿主机需支持用户命名空间，Compose 使用的 seccomp 配置随仓库提供。Web 的登录会话只在 Node 进程内存中保存。

## Windows 和 macOS

可以继续使用同一套 Docker Compose 部署。若希望直接连接本机的 Chromium 系浏览器，按以下步骤安装。新机器建议使用专用浏览器配置，重新通过 CookieCloud 导入登录状态。浏览器的 Cookie 加密与操作系统有关，跨平台直接复制配置目录可能无法恢复登录。

1. 安装 Git、Node 26、pnpm 12.18.0 和 Rust。克隆本分支，在 PT-depiler 目录运行 `pnpm install --frozen-lockfile`、`pnpm build:bridge`、`pnpm build:web`。
2. 克隆 `https://github.com/justmagic7211/ptd-cli.git`，切换到 `634eb11597ba7a1c0753ed51f8cb777dcecc653b` 并执行 `cargo build --release --locked`。`ptd` 与 `ptd-host` 生成在 `target/release`，请将两者放在同一固定目录。
3. 用刚构建的 `ptd` 运行 `ptd install --browser chrome --extension-id nepgkgeeaolkajdanjhgdpcemohmickc`。使用 Edge 时把 `chrome` 换为 `edge`。完全退出并重新打开目标浏览器。在扩展管理页开启开发者模式，选择“加载已解压的扩展”，选择 `dist-bridge`。
4. 在 PT-depiler 目录设置环境变量 `PTD_ADMIN_PASSWORD`，运行 `pnpm start:web`，访问 **http://127.0.0.1:8080**。Windows PowerShell 用 `$env:PTD_ADMIN_PASSWORD = '你的随机密码'`，macOS 用 `export PTD_ADMIN_PASSWORD='你的随机密码'`。如需局域网访问该桌面服务，可显式设置 `PTD_BIND=0.0.0.0`。同时运行多个浏览器实例时，可用 `ptd status` 找到目标实例，将完整 ID 设为 `PTD_INSTANCE`。

浏览器进程和 Node 进程需同时运行。可以最小化窗口。完全退出浏览器后，Web 页面会提示未连接。原 Chrome 与 Firefox 扩展的构建命令分别为 `pnpm build:dist` 和 `pnpm build:dist-firefox`。专用的 `dist-bridge` 有固定扩展 ID，并在安装时要求原生通信权限。

## 验证与来源

- `pnpm exec vue-tsc --noEmit` 检查扩展类型，`pnpm test:web` 验证登录、IPC、Cookie、聚合搜索、统计刷新、备份合并及两个下载器协议。
- 设置 `PTD_TEST_BROWSER` 指向已安装的 Chromium、Chrome 或 Edge 后，`node web-tests/parser-run.mjs` 会用离线样本验证 NexusPHP、Unit3D、Gazelle 搜索解析，以及 M-Team、Piggo、HDArea 的认证和种子获取。先运行 `pnpm build:web`，再运行 `node web-tests/browser-smoke.mjs`，可验证页面交互、备份预览和发送种子至本地模拟下载器。运行 `pnpm build:bridge` 后，`node web-tests/offscreen-routing.mjs` 会验证已构建扩展的后台消息和种子文件传递。
- 此分支的 GitHub Actions 从 Dockerfile 构建镜像，使用空配置启动 Compose，检查 8080 登录、实际扩展桥接、离线站点统计、下载器配置和备份合并，并验证重启与扩展缓存更新后的数据保留。
- 基于 [PT-depiler 上游提交](https://github.com/pt-plugins/PT-depiler/commit/397e10209e3c10f526b348f88f284cc594d9f82c) 和 [ptd-cli 上游提交](https://github.com/pt-plugins/ptd-cli/commit/896d0ecd26b592f0115fa354a34b7876edfadc32)。PT-depiler 的 MIT 声明见 `LICENSE`，ptd-cli 的 Cargo 清单声明 MIT。Docker 构建使用上述 fork 的固定 Rust 提交。
- 容器的 seccomp 配置来自 [Microsoft Playwright](https://github.com/microsoft/playwright/blob/a804c193562095b0da20e5d4679fa87e4c8e5563/utils/docker/seccomp_profile.json)，其许可证见 `deploy/LICENSE-playwright`。本分支补充了 `clone3` 返回 ENOSYS 的规则，供 libc 使用兼容调用。
