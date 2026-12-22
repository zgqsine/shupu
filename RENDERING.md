# 数谱简谱片段渲染

当前供旋律、节奏查找预览使用。入口在 src/render-fragment.ts，尚未作为独立软件包发布。运行 npm run build 后，可以在不启动编辑器的情况下调用以下接口。

```js
import { renderFragment } from './dist/render-fragment.js';

const { svg, width, height, anchors } = renderFragment('1/(2//2)//{34{123}}');
```

## 输入与输出

- 输入可以是查找简谱字符串，也可以是 src/fragment-notation.ts 的 parseMusic 产生的多行音符数组。换行表示同时开始的声部，<12;34> 表示临时分声部，{34{123}} 表示嵌套多连音。语法错误会抛出带说明的异常。
- 可选参数 meter 给出 numerator、denominator、groups。默认四四拍、每拍一组。offset 为起点距小节开头的时长，四分音符取 96。numeric 为真时按空格读取数字时长，以四分音符为 1。font 可指定数字字体。
- svg 是无页面边距的 SVG 字符串。width 和 height 是图像尺寸。anchors 给出各音符起点的 row、at、x、y，行号从 0 开始，at 相对片段开头。坐标以 SVG viewBox 为准，适合叠加高亮或同步播放指针，尚未提供逐元素命中区域。
- 空字符串返回空图。显示端可用 currentColor 指定颜色，字体须由宿主提供。

## 与整谱排版的关系

片段与整谱共用减时线连接规则、连线几何、多连音弧线和花括号绘制。片段按列对齐各声部，按实际内容计算行高，不补休止、不分页，不需要编辑器状态。片段只使用一个拍号，不承担歌词、分页、手动避让、打印或工程文件的完整布局。

分发独立版本前，应先稳定音符数据、时间和坐标约定，补充字体与授权清单、交互命中信息及跨环境渲染样例。回归用例见 tests/render-fragment.test.mjs。
