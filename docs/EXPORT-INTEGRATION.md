# 使用导出的规则和域名清单

代理规则可作为规则片段或规则集使用。先在客户端备份配置，再合并对应内容。本应用不会写入客户端配置。规则顺序会影响匹配，应放在已有兜底规则之前。

## 纯域名 TXT

如防火墙或其他工具支持每行一个域名的清单，选择「纯域名 TXT」，在「文件内容」核对后复制或保存。默认保留完整主机名，按名称去重并排序，输出 UTF-8 文本。行号只在预览中显示。生成的文件不含注释、规则前缀、通配符或策略组。

再次点击已选的「纯域名 TXT」，勾选「仅保留主域名」。软件依据内置公共后缀表提取可注册域名。例如 `api.example.com` 和 `img.example.com` 合并为一行 `example.com`，`a.example.co.uk` 变为 `example.co.uk`。条目页可逐个取消原始域名，文件页展示合并后的实际结果。仅在本次预览中保留这一选择。

合并开源规则时，精确域名与域名后缀都取其名称。TXT 不表达匹配类型，关键词会跳过，来源说明可单独下载。导入工具如何匹配主域名和子域名取决于其规则设置，请按需要选用。

## Clash / Mihomo

在「输出格式」选中「Clash / Mihomo YAML」后，再点一次展开选项。策略组名称与「只输出规则列表」仅用于该格式。

在客户端配置的 `proxy-groups` 中找到已有的策略名称，例如 `PROXY`，在展开选项中填写同一名称。已有 `rules` 段时，勾选「只输出规则列表（不含 rules:）」即可复制列表项，合并时请核对缩进。

## Rule Provider

将导出 YAML 保存为客户端能访问的 `./rules/castorice.yaml`，在现有配置中合并：

```yaml
rule-providers:
  castorice:
    type: file
    path: ./rules/castorice.yaml
    behavior: classical
    format: yaml
rules:
  - RULE-SET,castorice,dibao
```

`dibao` 要替换为实际已有的策略组；同名顶层键需合并。参阅 [Mihomo 规则集合文档](https://wiki.metacubex.one/config/rule-providers/)。

## sing-box

将导出 JSON 保存为 `./rules/castorice.json`。把以下内容合并到现有 `route` 中，`proxy` 替换为已有 outbound tag：

```json
{
  "route": {
    "rule_set": [
      {"type": "local", "tag": "castorice", "format": "source", "path": "./rules/castorice.json"}
    ],
    "rules": [
      {"rule_set": ["castorice"], "action": "route", "outbound": "proxy"}
    ]
  }
}
```

这是合并示例；启动客户端前用其配置检查命令验证。参阅 [sing-box Rule Set 文档](https://sing-box.sagernet.org/configuration/rule-set/)。实际客户端版本和已有配置可能有额外约束。

导出面板提供「抓取结果」和「抓取结果+开源规则库」。文件内容可切换到「完整显示」并保留行号。导出后的规则不会随本应用缓存自动更新。要获取新版本，重新预览并导出；合并外部规则时一并保留来源说明和许可证。
