import { tr } from "../i18n";
import { useState } from "react";
import { Box, Button, Typography } from "@mui/material";
import {
  ArrowForwardRounded,
  BrokenImageOutlined,
  CheckCircleRounded,
  ErrorOutlineRounded,
  ExpandMoreRounded,
  InsertDriveFileOutlined,
  ScheduleRounded,
} from "@mui/icons-material";
import lake from "../assets/help-lake.svg";
import "../styles/analysis-help.css";

const examples = {
  image: {
    get label() {
      return tr("图片超时");
    },
    get title() {
      return tr("页面已打开，只有图片超时");
    },
    get detail() {
      return tr(
        "正文和样式表已收完，图片区域可能暂时空白。保留首次访问时间和次数，只有图片请求标记为超时。",
      );
    },
  },
  style: {
    get label() {
      return tr("样式超时");
    },
    get title() {
      return tr("页面已打开，样式表超时");
    },
    get detail() {
      return tr(
        "正文和图片已收到，但字体、导航和分栏可能变回浏览器的默认排版。可在网络请求里检查 Stylesheet。",
      );
    },
  },
  page: {
    get label() {
      return tr("主文档超时");
    },
    get title() {
      return tr("主文档未收完，页面访问失败");
    },
    get detail() {
      return tr(
        "在导航时限内没能收完网页正文。这次不增加成功访问次数，可在「已访问页面」下的「其他页面记录」查看原因。",
      );
    },
  },
  normal: {
    get label() {
      return tr("正常加载");
    },
    get title() {
      return tr("页面和资源均已加载");
    },
    get detail() {
      return tr(
        "网页正文、样式和配图都已收完。页面记为已访问，后续异步请求会在观察期间继续记录。",
      );
    },
  },
} as const;
type Scene = keyof typeof examples;

const questions = () =>
  [
    [
      tr("怎样找到超时的请求？"),
      tr(
        "点击分析面板顶部的超时提示，或在「网络请求」的「状态」中选择「请求超时」。点开一行可查看地址、来源页面、耗时和失败原因。超时也计入「请求失败」。",
      ),
    ],
    [
      tr("为什么收到 200 也可能超时？"),
      tr(
        "HTTP 200 表示收到了成功响应的状态码。若响应内容没在时限内传完，状态会显示「200 · 超时」。主文档没收完会影响本次页面判定，图片、样式、脚本或字体超时只影响各自的请求。",
      ),
    ],
    [
      tr("图片缺失、布局变乱或内容空白，先看哪里？"),
      tr(
        "缺图先看图片（Image），排版异常先看样式表（Stylesheet）。内容空白或按钮失效时再看脚本（Script）及数据接口（XHR、Fetch）。超时、服务器报错和浏览器拦截的原因不同，可在请求详情中核对。",
      ),
    ],
    [
      tr("自行交互中途停止，为什么显示已中断？"),
      tr(
        "自行交互会记录浏览器实际报告的超时。手动停止或关闭标签页时，还在传输的请求可能显示「已中断」。长连接、轮询仍在运行，也不代表页面访问失败。",
      ),
    ],
    [
      tr("导航超时、观察时长和页面间隔有何区别？"),
      tr(
        "快速和深度模式先等待网页加载。达到导航时限时，若主文档已成功打开，会保留访问记录并继续观察异步请求。达到静默条件可提前结束观察。深度扫描仅在准备访问下一页时等待页面间隔。整个任务仍受总时长限制。",
      ),
    ],
  ] as const;

function SamplePage({ scene }: { scene: Scene }) {
  if (scene === "page")
    return (
      <div className="help-paper help-unavailable" aria-hidden="true">
        <InsertDriveFileOutlined />
        <strong>{tr("等待网页正文超时")}</strong>
        <span>{tr("尚未收到完整页面")}</span>
      </div>
    );
  return (
    <div
      className={"help-paper" + (scene === "style" ? " help-plain" : "")}
      aria-hidden="true"
    >
      <div className="help-masthead">
        <strong>{tr("湖畔日报")}</strong>
        <span>{tr("首页　今日　城市")}</span>
      </div>
      <div className="help-story">
        <div>
          <small>{tr("城市漫游　/　特别报道")}</small>
          <strong>{tr("沿湖步道开放，清晨多了一处观景台")}</strong>
        </div>
        {scene === "image" ? (
          <div className="help-photo">
            <BrokenImageOutlined />
          </div>
        ) : (
          <img className="help-photo" src={lake} alt="" />
        )}
      </div>
    </div>
  );
}

export default function AnalysisHelp({
  timeouts,
  showTimeouts,
}: {
  timeouts: number;
  showTimeouts: () => void;
}) {
  const [scene, setScene] = useState<Scene>("image");
  const example = examples[scene];
  const failed = scene === "page";
  const requests = failed
    ? [["Document", tr("主文档"), true] as const]
    : ([
        ["Document", tr("主文档"), false],
        ["Stylesheet", tr("样式表"), scene === "style"],
        ["Image", tr("图片"), scene === "image"],
      ] as const);
  return (
    <Box
      className="analysis-body scroll-region analysis-help"
      role="region"
      id="analysis-help"
      aria-labelledby="analysis-help-toggle"
      tabIndex={0}
    >
      <div className="help-inner">
        <Typography component="h2" variant="h6">
          {tr("页面加载与超时")}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {tr("选择一个示例，看看网页外观和扫描记录会怎样变化")}
        </Typography>
        <div
          className="help-choices"
          role="radiogroup"
          aria-label={tr("加载示例")}
        >
          {(Object.keys(examples) as Scene[]).map((key) => (
            <label key={key}>
              <input
                type="radio"
                name="loading-example"
                value={key}
                checked={scene === key}
                onChange={() => setScene(key)}
              />
              <span>{examples[key].label}</span>
            </label>
          ))}
        </div>
        <div className="help-example">
          <div className="help-preview">
            <div className="help-preview-bar">
              {tr("示例网页")}
              <span>{tr("快速扫描 · 导航时限 2 秒")}</span>
            </div>
            <SamplePage scene={scene} />
          </div>
          <div className="help-ledger">
            <div className="help-preview-bar">
              {tr("网络请求")}
              <span>{tr("已访问 {0} 页", failed ? 0 : 1)}</span>
            </div>
            <ul aria-label={tr("示例请求")}>
              {requests.map(([kind, label, slow]) => (
                <li key={kind}>
                  <div>
                    {label} <span lang="en">{kind}</span>
                  </div>
                  <Box
                    component="strong"
                    sx={{
                      color: slow
                        ? failed
                          ? "error.main"
                          : "warning.main"
                        : "success.main",
                    }}
                  >
                    {slow ? <ScheduleRounded /> : <CheckCircleRounded />}
                    {slow ? tr("超时") : "200"}
                  </Box>
                </li>
              ))}
            </ul>
          </div>
        </div>
        <Box
          aria-live="polite"
          aria-atomic
          className="help-verdict"
          sx={{ color: failed ? "error.main" : "success.main" }}
        >
          {failed ? <ErrorOutlineRounded /> : <CheckCircleRounded />}
          <div>
            <strong>{example.title}</strong>
            <Typography variant="body2" color="text.primary">
              {example.detail}
            </Typography>
          </div>
        </Box>
        {timeouts > 0 && (
          <Button
            size="small"
            onClick={showTimeouts}
            endIcon={<ArrowForwardRounded />}
          >
            {tr("查看本次采集的 {0} 条超时请求", timeouts)}
          </Button>
        )}
        <Typography
          component="h3"
          variant="subtitle1"
          sx={{ mt: 2, fontWeight: 700 }}
        >
          {tr("常见问题")}
        </Typography>
        {questions().map(([q, a]) => (
          <details key={q}>
            <summary>
              {q}
              <ExpandMoreRounded />
            </summary>
            <Typography variant="body2" color="text.secondary">
              {a}
            </Typography>
          </details>
        ))}
      </div>
    </Box>
  );
}
