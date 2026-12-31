# Cloudflare DNS（飞牛 fnOS 应用）

在飞牛 fnOS 桌面上直接管理 Cloudflare 的 DNS 解析，不用每次登录 Cloudflare 后台。非 Cloudflare 官方应用。

## 功能

- 添加、修改、删除 A、AAAA、CNAME、TXT、MX、NS、SRV、CAA、PTR 记录（其他类型可查看和删除）
- 开关 Cloudflare 代理，搜索和按类型筛选，导出解析备份
- 多个域名可在右上角切换，适配深色模式和手机
- 通过飞牛统一网关访问，复用飞牛登录状态，不额外开放端口，仅管理员可用

## 安装

需要 fnOS 1.1.3100 或更高版本，并先在应用中心安装 Node.js v22。

1. 从 [Releases](https://github.com/LiamHua/Cloudflare_DNS_FnOS/releases/latest) 下载最新的 `.fpk` 安装包（x86 和 ARM 通用）
2. 飞牛应用中心 → 手动安装 → 选择下载的文件。安装包已加开发者签名
3. 用管理员账号打开应用，填入 API Token

### 从旧版 `cfdns` 换过来

包名已由 `cfdns` 改为 `com-liamhua-cfdns`，飞牛会把它当成一个新应用，不会覆盖旧版。先安装新版并重新填入 API Token，确认能看到解析记录后，再卸载旧版“Cloudflare DNS 管理”。

### 创建 API Token

1. 打开 [Cloudflare 的 API Tokens 页面](https://dash.cloudflare.com/profile/api-tokens)，点 Create Token
2. 选择 **Edit zone DNS** 模板，再添加权限 **Zone / Zone / Read**
3. 在 Zone Resources 里选择要管理的域名

Token 以明文保存在 NAS 上应用的配置目录（`token.json`，仅应用用户和 root 可读），不会返回到网页。DNS 改动会记录到应用日志。

## 自行打包

需要飞牛官方工具 [fnpack](https://developer.fnnas.com/docs/cli/fnpack)。

本地测试用的无签名包：

```sh
fnpack build --nosign --directory cfdns
```

在 Windows 上打包会丢失 Linux 权限位，还要再运行一次：

```sh
python tools/fix_fpk_modes.py com-liamhua-cfdns.fpk
```

正式发布的签名包要在 Linux 或飞牛上打，因为签名后不能再修复权限。证书申请见[应用签名](https://developer.fnnas.com/docs/quick-started/app-signing/)，私钥不要放进仓库：

```sh
fnpack build --key /path/to/developer.key --cert /path/to/developer.crt --directory cfdns
```

## 开发

需要 Node.js 22 或更高版本，没有第三方依赖。

```sh
node --test tests/app.test.mjs   # 测试
node tests/preview.mjs           # 本地预览，使用模拟数据，终端会打印测试 Token
```

- `cfdns/`：应用源码，也是打包目录
- `tests/`：测试、模拟的 Cloudflare 接口、图标生成脚本
- `tools/`：打包辅助脚本
