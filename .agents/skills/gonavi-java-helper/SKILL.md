---
name: gonavi-java-helper
description: >-
  Apply Alibaba Java coding conventions for GoNavi Java helper tools and test
  fixtures under `tools/jmx-helper/**` and `internal/jvm/testdata/**`. Activate
  ONLY when reading, writing, or reviewing Java code in GoNavi.
---

# GoNavi Java 规约（阿里巴巴手册落地）

适用范围：`tools/jmx-helper/**`、`internal/jvm/testdata/**`（完整条款遵循阿里巴巴 Java 开发手册）。

**【强制】**
1. 类名 `UpperCamelCase`，方法/变量 `lowerCamelCase`，常量 `UPPER_SNAKE`；禁止拼音缩写。
2. 工具类 `final` + 私有构造（参考 `JmxHelperMain`）。
3. 禁止空 `catch (Exception)`；helper 的 stdout JSON 协议可捕获后写入 `ok/error`，但必须携带异常类型。
4. 魔法值抽常量；对象比较用 `Objects.equals`；字符串编解码显式指定 `StandardCharsets.UTF_8`。
5. 单个 Java 文件 ≤ 400 行，方法 ≤ 80 行；JMX 协议逻辑放 `JmxRuntime`，不把 `main` 写成上帝方法。
6. 禁止向日志输出密码或连接串；`stdout` 仅用于约定 JSON 协议。
