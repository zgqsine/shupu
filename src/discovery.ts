import { commandReason } from './command-state.js';
import { readSelection } from './selection-context.js';
import { featureMatch } from './search-terms.js';
import { keyName, normalizeSearch } from './shortcuts.js';
import type { Shortcut, ShortcutScope } from './shortcuts.js';

const depths = ['入门', '进阶', '深度'] as const;
const topics = ['录入', '选区', '节奏', '音高', '歌词', '符号', '声部', '版面', '结构', '播放', '文件', '导出', '界面'] as const;
type Topic = typeof topics[number];
type Inspiration = [depth: 1 | 2 | 3, topics: Topic[], title: string, detail: string];
const inspirations: Inspiration[] = [
  [1,['界面'],'只找回一个窗口','右键点击窗口标题栏，就能恢复这个窗口的位置和大小，其他窗口不动。'],
  [1,['界面','版面'],'只恢复一类样式','纸张设好了，只想重设页码？切到「页码」，点「恢复默认」旁的箭头，选择恢复当前分类。'],
  [2,['界面','符号'],'单独恢复符号顺序','在「编辑 → 恢复默认设置」中先全不选，再勾选要恢复的排列。重新打开这个窗口还可撤销上次恢复。'],
  [1,['录入','音高'],'只改一个数字','单击谱中的 2 再按 3，这个音就改成 3，原来的时值不变。'],
  [1,['录入'],'从中间接着写','双击一个数字即可从这里连续录入。竖线标出下一次写入的位置，按 Esc 回到常规编辑。'],
  [1,['录入','节奏'],'写出第一小节','在 4/4 拍的空小节按 N、R，再依次按 1、2、3、5，四个四分音符正好写满一小节。'],
  [1,['节奏','录入'],'一拍写两个音','以四分音符为一拍时，按 E 再输入 1、2，两音各占半拍。按 R 回到一音一拍。'],
  [1,['录入','节奏'],'从附点回到普通时值','按 Q 到 Y 中的时值键会同时取消附点。即使按的是当前时值，也能回到无附点。'],
  [1,['节奏','录入'],'给旋律留出呼吸','0 写入当前时值的休止。音符输入时按住 Tab 再按 0，会用休止补足当前拍组。'],
  [1,['音高','录入'],'改刚输入的音','录入后竖线已经向前，蓝色数字仍可用 ↑、↓ 调高或调低。'],
  [1,['音高','符号'],'同一个音再奏','同音线把相同音高连成一次持续发声。选中同音线按 Delete，后半段就有了独立的起音。'],
  [1,['播放','音高'],'听清叠音中的某一音','单击叠音里的数字只试听这一音。用方向键从旁边移到这里，可以听到整个叠音。'],
  [1,['选区','声部'],'在同一拍换声部','选中数字，Ctrl+↑ 或 Ctrl+↓ 转到相邻声部的对应拍位，方便核对和声。'],
  [1,['选区','录入'],'从首音选到末音','单击第一个音，再按住 Shift 点最后一个音，中间的音乐也一起选中。'],
  [1,['选区','声部'],'一起选中伴唱','先在旋律里选一段，再按 Shift+↓ 把下方声部的相同时间范围纳入选区。'],
  [1,['选区','录入'],'同样的两小节再来一遍','选中两小节按 Ctrl+C，点目标小节首音按 Ctrl+V，即可从这一拍开始覆盖写入。'],
  [1,['节奏','选区'],'把伴唱换成旋律的节奏','选旋律按 Ctrl+Shift+C，再选伴唱的起点按 Ctrl+Shift+V。伴唱沿用自己的音高。'],
  [1,['录入','歌词'],'一个字唱几个音','先选出这些音，再从「添加 → 连线」选音节线。填词时下一个字会跳到线外。'],
  [1,['歌词','录入'],'给反复段填第二段词','选中首音按 L 进入填词，再按 ↓ 到下一段。两段歌词会共用同一行旋律。'],
  [1,['歌词'],'给不同唱段加名字','选中歌词后，从「添加 → 歌词」加前缀，可把段号改成「领唱」或「合唱」。'],
  [1,['符号','录入'],'先选记号再写音','音符输入时先点顿音，再写数字，顿音就落在新音上。后面的音不会自动带上它。'],
  [1,['符号','版面'],'给演唱提示加底色','编辑说明文字时选中几个字，用「文字底色」标出重点。其他文字保持原样。'],
  [1,['界面','选区'],'给排练重点上色','选中需要强调的音，在属性里改元素颜色。取消选择后，蓝色选中提示就会让出原色。'],
  [1,['播放','界面'],'边听边翻到别处','播放时手动滚动谱面，画面会停在你翻到的位置。按 F 回到当前播放行。'],
  [1,['播放','界面'],'放慢难唱的一句','播放设置里的试听速度选 80%，可以慢听音符之间的关系，谱面上的速度记号保持不变。'],
  [1,['播放','节奏'],'提前听一小节拍子','在播放设置中把预备拍设为一小节，正式起音前就有一小节的准备时间。'],
  [1,['播放','选区'],'量一句歌有多长','选中一句旋律，悬停在底栏「统计」上可查看选段时长。取消选择后显示全谱信息。'],
  [1,['版面','界面'],'把谱面放大一点','按住 Ctrl 滚动鼠标滚轮可调整谱面倍率。右下角也可以直接输入百分数。'],
  [1,['版面','文件'],'在谱上改标题','双击标题直接改字。副标题和作词、作曲等署名可以分别调整。'],
  [1,['文件','导出'],'给同伴发一份看谱版','PDF 适合保留排版。还要继续改音符时，另存一份 .shupu 工程。'],
  [1,['文件','导出'],'只发其中两页','在导出谱面的页范围输入 1,3，文件就只包含第 1、3 页。连续几页可以写成 2-4。'],
  [1,['导出','版面'],'同一份谱印黑白版','导出时选「纯黑白」，彩色标记会转成黑白，文字底色会去掉。工程仍保留原色。'],
  [1,['文件','界面'],'再看一遍谱例','从帮助菜单打开《数谱教程乐谱》会得到一份新副本，可以直接改动里面的音符。'],
  [1,['界面','版面'],'把属性放在谱面下方','拖动「属性」标签到工作区下边缘，每组属性会排成一列。拖到另一面板的标题栏就能合并。'],
  [2,['界面'],'暂时不吸附','拖动面板时按住 Ctrl 可自由放置。按 Esc 取消这次移动。'],
  [1,['界面','符号'],'多留一点谱面空间','「偏好设置 → 视图」里可选紧凑布局、仅显示符号图标，或让独立属性栏在没有选区时收起。'],
  [2,['界面','版面'],'拖动名称调数值','在属性栏左右拖动数值框前的名称可调节数值，同时按住 Shift 可细调。'],
  [2,['声部','版面'],'两行共用一个名称','在声部设置中勾选「与上方声部共用名称」，两行之间就会居中显示共用名称。混音仍可分别调整。'],
  [1,['歌词','选区'],'跨音符找英文歌词','查找英文歌词时可以照常输入单词间的空格，连起来输入也能找到同一处。'],
  [1,['播放','声部'],'排练时快速切换混音台','按 F10 打开或收起混音台。要单听某个声部，可点这一列下方的 S。'],
  [2,['界面'],'让窗口重新适应内容','手动拉高导出等窗口后，双击上边或下边，窗口就会随选项增减自动调整高度。'],
  [1,['界面','版面'],'只看最终谱面','F8 打开演示视图，隐藏编辑标记。空格控制播放，再按 F8 或 Esc 回到原来的选区。'],
  [1,['文件','界面'],'从另一个窗口找回乐谱','「文件 → 恢复记录」列出不同工作区。旧版本可以作为副本打开，和手头的谱子对照。'],
  [2,['播放','文件'],'保存排练用的混音','调整各声部声像和音量后保存工程，下次打开还能接着用。想恢复合唱效果时记得核对独听和静音。'],
  [2,['选区','导出','播放'],'只给一个声部导出副歌','先选中副歌，再在音频导出中选「当前选区」和「指定声部」。选区决定时段，声部决定听到谁。'],
  [2,['文件','导出'],'换电脑后核对字体和音色','「视图 → 检查工程资源」能检查图片与音色库。读取本机字体后还能对照字体名称。'],
  [2,['界面','歌词'],'直接展开替换','Ctrl+Shift+F 展开替换栏。查找连续歌词后，可以逐处确认，也可以在指定声部全部替换。'],
  [3,['导出','播放'],'音频的尾音留白','导出 WAV 或 MP3 时可预留尾音时间。让曲末的延音自然收束，预计时长和文件大小也会随之更新。'],
  [1,['播放','选区'],'从另一拍继续听','暂停后选中另一拍，浅蓝线会移到新位置。再按空格从那里续播。同拍换声部会保留暂停进度。'],
  [1,['音高','录入'],'从 7 到上方的 1','默认按相邻音决定八度。连续输入 7、1 会向上走一级。方括号仍可为下一音指定八度。'],
  [1,['节奏','录入'],'一键补到拍尾','输入模式下，按住 Tab 再按 5，剩余的拍组用 5 补齐。换成 0 补休止，换成 X 补节奏音。遇到已有音符会提前停下。'],
  [2,['节奏','录入'],'改刚才的音','竖线已经走到下一拍，蓝色仍标着刚输入的音。Alt+E 能把它改成八分音符，下一音仍用原来的时值。'],
  [1,['录入','音高'],'只擦掉音高','仅改音高时，Delete 让当前音变回待填音。Backspace 退回上一音再清空音高，歌词和时值都留在原位。'],
  [2,['节奏','录入'],'重新按一次时值键','附点还亮着时，再按一次当前时值键就能回到无附点。偏好设置里也可以让附点只用一次。'],
  [1,['选区','声部'],'从此处一直选到最后','Shift+End 把选区延伸到本声部可见的末尾，Shift+Home 向前选到开头。'],
  [2,['符号','节奏'],'把持续音断开','点选自动跨小节的同音线按 Delete，两边各自起音。原来的时值总和不变。'],
  [2,['版面','符号'],'隐藏但保留空间','先在属性中只关闭可见性，后续按 H 会保留排版设置。用 Shift+H 可单独切换参与排版。'],
  [2,['播放','声部'],'合唱一起延长','同一个长音上各声部都写延长记号，播放只延长一次。换气则只让所在声部提前收音。'],
  [1,['界面','版面'],'用中英文名寻找字体','在字体框输入「楷体」或 KaiTi 可以找到同一字体。点 ☆ 收藏，常用字体就能排在列表前面。'],
  [2,['版面','界面'],'确认字体在当前设备上是否可用','首次展开字体列表时，支持的设备会尝试读取本机字体。✓ 标出本机列出的字体，新装字体后可点右上角的刷新图标。'],
  [1,['音高','录入'],'升一级和升半音','选中 1，按 ↑ 会得到 2，按 PgUp 则得到 ♯1。从 3 升到 4 本来就只有半音，两种按法结果相同。'],
  [1,['声部','文件'],'四部合唱配钢琴','新建时选「SATB＋钢琴」，合唱和钢琴自动分组。左右手的无点音位相同，低音可用下加点表示。'],
  [2,['节奏','声部'],'预览同时开始的旋律','查找旋律时，Ctrl+Enter 换行可以并列搜索常设声部。只在一段里分声部时，写成 1<23;45>6，预览用花括号标出分开与合拢的位置。'],
  [3,['节奏','界面'],'嵌套的多连音怎样计数','查找框里的 {34{123}} 外层是四连音。内层的三个音占两份时值，加上前两个音，合计四份。写成 {4:3;34{123}} 也能明确指定外层比例。'],
  [1,['界面','选区'],'用谱面填写查找框','先选几个音，右键搜索这段旋律。切换到节奏后点「从选区读取」，可以只找长短相同的片段。'],
  [1,['界面','选区'],'找回浮动窗口','把查找或校对窗口拖到一边，腾出谱面空间。用「视图 → 工作区 → 将浮动窗口移回屏幕」可把窗口移回。'],
  [1,['录入','界面'],'按键名称也能搜','在快捷键设置中输入 up、ArrowUp 或 ↑，都能找到使用上方向键的操作。'],
  [2,['节奏','选区'],'找出同一种节奏','节奏查找中输入 X/.X//，可找前附点节奏。允许整体时值缩放后，也能找到按比例延长的写法。'],
  [2,['声部','音高'],'同时查两个声部','在旋律查找框输入 1235，按 Ctrl+Enter 再输入 1513，可在教程谱找出这两行同时出现的位置。'],
  [2,['录入','选区'],'把删掉的音放到别处','删去一个音，选中目标位置按 D，能放回这个音，之前复制的内容仍在剪贴板里。'],
  [2,['声部','结构'],'单独合并分谱休止','打开分谱，在整段休止中点一个 0 再按 M。总谱里其他声部可以继续演奏。'],
  [2,['音高','选区'],'寻找移调后的主题','勾选允许旋律移调，查找框按音程比较。再忽略八度，可以找到高低八度交替的主题。'],
  [2,['音高','结构'],'按音程转调','当前调号为 1=C4，在下一小节选择下方纯四度，无点音位就会切换为 1=G3。'],
  [2,['符号','版面'],'只改连线外观','选中连音线，在属性的线型中选前虚后实。原来的播放方式和歌词导航都保留。'],
  [2,['节奏','录入'],'查找还没填完的旋律','查旋律时可用 ? 代表待填音或任意发声音。查节奏时，待填音与普通音符一样参与匹配。'],
  [3,['声部','音高'],'沿着叠音的一条声部查找','两个叠音默认按高低次序分别跟踪。允许交叉匹配后，也能从前一组的低音接到后一组的高音。'],
  [3,['声部','结构'],'指定临时分部','在查找框用 1<23;56>4 表示从 1 分成两行，分别唱 23、56，再汇合到 4。'],
  [3,['节奏','符号'],'只找连写的同音','旋律查找中写 (11)，严格匹配会找两个四分音符相连的同音链。关闭严格匹配，也能找到 1-。'],
  [3,['节奏','选区'],'输入多连音比例','{3;1/2/3/} 表示三个八分音符的三连音。写成 {5:3;12345} 可指定五音占三音时长。'],
  [3,['音高','符号'],'只找写出来的还原号','输入 n3，勾选「匹配实际显示的变音号」，可区分写了还原号的 3 和普通的 3。'],
  [1,['结构','符号'],'排练标记接着编号','第一处填入 Ⅰ 或 一，下一处就会建议 Ⅱ 或 二。新文字已全选，直接打字可换成自己的标记。'],
  [1,['界面','文件'],'边翻边试','帮助里的《数谱教程乐谱》每页一个主题。可以直接在谱上试，改乱了重新打开即可。'],
  [1,['选区','播放'],'听一小段','先选几个音，再打开循环。换到别处修谱，仍能听到刚才选的部分。'],
  [2,['选区','播放'],'把循环留在长音中间','选中一条增时线再循环，只听这段延续的时间。'],
  [2,['界面','播放'],'看到谱面和演奏的时长差','悬停底栏统计，看看反复展开后的预计演奏时间。'],
  [1,['界面','符号'],'重复刚才的重音','先加一个重音，再选下一处按 D，不用反复去找按钮。'],
  [2,['版面','符号'],'重复相同的偏移','用 Alt 和方向键微调记号，再选另一个记号按 D。'],
  [1,['界面','文件'],'带走自己的符号与设置','在「帮助 → 备份个人设置」中可一并带上自定义符号和外部 SF2 音色库。乐谱工程要另存。'],
  [2,['界面','选区'],'找回先前的选段','在编辑菜单打开定位与历史，点选一条选择记录就可回去。'],
  [2,['界面','播放'],'按时间找到谱上的音','按 Ctrl+J 输入 1:30，跳到演奏一分半时的谱面位置。'],
  [2,['界面','结构'],'快速跳过几小节','快速跳转里输入 +8 前进八小节，输入 P3 直接翻到第三页。'],
  [2,['声部','版面'],'只改某个声部的小节线','点中那一段，在属性里设置线型和上下延伸。反复仍由整首谱共享。'],
  [2,['声部','音高'],'排查过高的合唱音','在声部设置里展开音域，输入 C#4 或 ♭D4 等音名，可以按实际发声或记谱音高复核。'],
  [3,['界面','版面'],'追查手调位置','校对高亮可以找出手动移动过的元素，选中后能只恢复自动位置。'],
  [1,['录入','音高'],'连续输入同一个音','输入数字后按 D，按上一个音的音高与时值继续录入。'],
  [2,['界面','歌词'],'逐处核对歌词','查找框中按 Enter 向后、Shift+Enter 向前。到最后一处再按会回到开头。'],
  [2,['界面','版面'],'穿过叠置的图形','按住 Alt 在同一处单击，逐个选中叠放的元素。加上 Shift 可以反向切换。'],
  [2,['结构','版面'],'给校对留出空间','在导航与校对中拖动分隔线调整三栏宽度。点上方栏名可临时收起一栏。'],
  [2,['符号','导出'],'把批注转成谱面说明','选中批注后在属性里转为说明文字，拍位和格式保持不变，导出时会带上正文。'],
  [3,['版面','符号'],'在两处分别附着','弧线起点附着后，终点自动进入附着模式，第三点用来调整弧度。'],
  [2,['歌词','选区'],'同时改几处歌词','查找与替换能跨音符查歌词。用等长新词替换，原来的配位保留。'],
  [2,['声部','播放'],'给声部留一点左右空间','在混音台轻轻向两侧调节声像，双击回到中央。'],
  [3,['符号','导出'],'交换后再检查同音弧线','JP-Word 谱中两个相邻同音之间的弧线可能表示两次发音。听一下，再决定是否改成连音线。'],
  [1,['符号','版面'],'只收下已经画好的点','画折线时用 Shift+Enter 收尾，鼠标所在的预览点不会加进去。Enter 仍用于确认当前点。'],
  [2,['符号','版面'],'让弧线穿过指定位置','弧线先定起点、终点，再点弧线要经过的位置。画好后双击还能拖动弧上点。'],
  [2,['符号','版面'],'在折线中间加一个弯','双击折线进入节点编辑，再双击想拐弯的线段。拖动新增的点即可。'],
  [3,['符号','版面'],'让拐点跟随一端','编辑标注引线时，选中拐点，在属性里点「随终点」。移动终点时，最后一段的方向和长度就能保持。'],
  [2,['歌词','界面'],'恢复段号的自动斜体','在歌词前缀编辑栏里右击斜体按钮，就能重新按输入内容自动判断斜体，保留其他格式。'],
  [2,['符号','音高'],'给倚音加指法','点倚音的小数字，再选指法或弓法。单独点记号，可以把它复制给另一个倚音。'],
  [1,['版面','选区','结构'],'只合并这段空小节','选连续休止里的一个 0，用「合并连续休止小节」。多选几处可以一次处理几段。'],
  [1,['歌词','版面'],'只复制花括号','点歌词前的花括号，复制到另一处歌词。唱词保持原样，段号也可以这样搬。'],
  [2,['歌词','符号'],'段号斜写，人名正写','歌词前缀填 2. 会自动用斜体，改填演唱者姓名后恢复正体。也可在前缀属性里自己指定。'],
  [1,['界面','符号'],'让形状栏留在手边','把「形状」的标题拖出左栏。切换到属性时仍能再挑一个形状。'],
  [2,['选区','版面'],'只改这一处调号','单击标题区的调号，在属性里改成完整音高。改回「跟随样式」即可沿用全谱设置。'],
  [2,['版面','符号'],'让圆圈跟着一个音走','选中音符，点形状栏的椭圆，选中心附着。音符排到别处，圆圈会跟着移动。'],
  [2,['版面','界面'],'穿过图形点谱面','把图形的鼠标点击设为「允许穿透」。需要改这个图形时，按住 Alt 单击它。'],
  [3,['符号','版面'],'两端各有一个锚点','画标注引线时，一端可附着音符，另一端自由放置。选中后还可以分别重新定位两端。'],
  [2,['符号','文件'],'把形状留作下次用','选中画好的形状，在属性中保存至自定义符号，便可在其他乐谱复用。'],
  [2,['版面','选区'],'让三个框之间留白相等','同时选中同页的三个或更多图文对象，用横向或纵向等距。完成后可组合移动。'],
  [1,['界面','符号'],'常用记号放在手边','展开「更多」，按住 Alt 把常用符号拖回主栏。收起哪些符号由你决定，拖宽左栏不会改变它们的归属。'],
  [2,['音高','声部'],'一个调号写出两组音位','样式的记谱规则里选「各声部完整音高」，不同八度按声部顺序合写，如 1=G4/G3。'],
  [2,['歌词','版面'],'在任意一词前标明演唱者','选歌词，在「歌词前缀」填（男）或人名。不会多占一个音，也能用花括号标出分唱。'],
  [2,['歌词','录入','符号'],'连奏时也能逐音配词','+ 开始音节线，Alt++ 开始普通连音线。后者默认逐音导航，两种线都能用 = 结束。'],
  [2,['录入','节奏'],'让切分节奏露出拍点','按住 Shift 输入 1 至 7 或 X，跨拍音会按拍界拆写并连起来。选中音符可改回原写法。'],
  [3,['音高','版面'],'给提醒用的还原号加括号','在记谱规则里把辅助变音号设为圆括号并缩小，必要的变音号仍保持原样。'],
  [3,['音高','声部','播放'],'用记谱音输入移调乐器','降 B 单簧管的移调填 −2，写下的 C 会按低两个半音的音高播放。'],
  [2,['符号','播放'],'一个选段加厚八度','给选段加高八度重复，就能听到原音和高八度同时演奏。需要只听高音时选高八度移位。'],
  [2,['符号','播放'],'让叠音从上往下响','在叠音上添加逆琶音，可听到高音先起。属性里关闭影响播放可保留波线。'],
  [2,['结构','版面','声部'],'休止的小节合起来看','在记谱规则开启整小节休止合并。总谱只合并当前可见声部全部休止的连续空小节。'],
  [2, ['节奏', '选区'], '只选待填音', '选中一个待填音后使用「选择相似元素」，就能找到同类位置，跳过休止和 X。'],
  [2, ['符号', '选区'], '把一串倚音搬到另一处', '一起选中相连的倚音，复制后点另一主音粘贴，组内的连线也会跟过去。'],
  [2, ['版面', '选区'], '沿用页码的外观', '复制一个调整过的页码，选中另一页的页码再粘贴。显示样式随之改变，页码仍然自动计算。'],
  [3, ['符号', '选区', '导出'], '核对要印出来的批注', '选中拍位批注，使用「选择相似元素」按是否随谱面输出筛选，再检查文字和可见性。'],
  [1, ['录入', '音高', '节奏'], '只改音高', '用音符输入按钮右边的箭头选「仅改音高」。原有时值和附点会保留，方向键可按完整同音链移动，默认 Alt+左右键可逐段移动，包括休止与增时线。'],
  [1, ['界面', '符号'], '找命令和找符号', '最上方可搜索命令、快捷键和菜单名。找某个谱面符号时，也可以用符号面板的搜索框。'],
  [1, ['录入'], '写满末小节，直接接着写', '音符输入时，录入点停在终止线前就表示已经写到曲末。继续输入下一个音，数谱会自动补小节。'],
  [2, ['录入', '选区'], '粘贴后接着写', '常规编辑时粘贴的旋律会保持选中，方便整段移调。要连续粘贴同一段旋律，可先进入音符输入，每次粘贴后录入点都会移到下一处。'],
  [2, ['录入', '节奏', '选区'], '把节奏套给另一段旋律', '选同一声部的一段音符，执行「复制节奏」，再点目标起音执行「粘贴节奏」。它有独立于普通复制的剪贴板。'],
  [3, ['录入', '节奏'], '缩短前音，让后音补齐', '常规编辑时按住 Shift 点更短的时值。若同小节中紧接着另一个音，后音可向前延长，结束拍位保持原样。'],
  [2, ['录入', '符号'], '让下一音自动带上记号', '在音符输入状态先点顿音、力度或换气记号。移动录入点或换声部后，待用记号仍会留给下一个录入的音。'],
  [2, ['录入', '音高', '界面'], '把三点、四点八度按钮显示出来', '打开记谱栏末尾的齿轮，在「记谱」中点亮相应的眼睛。上三点、上四点、下三点、下四点默认隐藏。'],
  [1, ['界面', '录入', '播放'], '精简工具栏', '齿轮中可分别调整记谱和播放按钮。隐藏某个按钮后，仍可使用原有快捷键。也能增删分隔线和调整顺序。'],
  [2, ['选区', '界面'], '左右两种框选', '用右键从左向右拖，完整框住的元素才会选中；从右向左拖，边框碰到即选中。'],
  [1, ['选区', '节奏'], '只框选音乐选段', '按住 Shift 用左键拖过音符和休止符。也可以用 Shift 加方向键扩选，用 Ctrl+Shift 加方向键扩大到小节或声部。'],
  [2, ['选区', '节奏'], '用增时线作为选区端点', '数字和增时线能独立点选。要选到延续音的后半部分，可以直接从增时线开始或结束选区。'],
  [1, ['选区', '界面', '声部'], '确认选区覆盖哪些声部', '底栏和属性区会列出实际选中的元素类型、声部以及拍位范围。跨声部扩选后可以先看一眼再操作。'],
  [2, ['选区', '符号', '歌词'], '一次找到同类记号', '先选中一个元素，再打开「选择相似元素」。可按元素类型和范围筛选，适合集中检查力度、歌词或其他记号。'],
  [3, ['选区', '结构', '文件'], '连调号、拍号和反复一起复制', '选中源小节后用「编辑 → 节奏与特殊复制 → 复制整小节和调拍反复」。点目标小节开头，再用普通粘贴。'],
  [2, ['节奏', '结构'], '谱面拍号和实际拍数可以不同', '在小节属性分别填写谱面拍号和实际拍号，适合弱起、末小节补足或插入不完整小节。'],
  [3, ['节奏', '录入'], '在多连音里再做一组多连音', '在现有组内选择边界合适的区间，使用自定义多连音。区间要能完整容纳新组。'],
  [3, ['节奏', '版面'], '局部改减时线', '选连接右侧的数字，在「减时线属性」设断开、独立或只接前几层。拍号和实际时值保持原样。'],
  [2, ['音高', '结构'], '改调号时先决定什么保持原样', '双击标题区调号。可选保留简谱数字、改绝对音高，也可以保留绝对音高、重新计算简谱数字。'],
  [3, ['音高', '录入', '声部'], '录入八度与无点八度分开设', '在声部设置里，默认输入八度影响录入，无点显示八度决定哪一组数字不加点。常用于男声和不同音区的器乐。'],
  [3, ['音高', '符号'], '强制印出提示性升降号', '选中音符数字，在属性里勾选「强制显示升降号」。适合在可能误读的位置补一个提示。'],
  [1, ['歌词', '录入'], '直接把一段歌词粘到谱上', '进入谱面填词后粘贴纯文本。中文间的空格和换行不会占唱位，英文的连续空白只分一次词。'],
  [1, ['歌词', '节奏'], '先配词，再填音高', '待填音和 X 也有唱位。先写好节奏和歌词，再补音高。'],
  [2, ['歌词', '选区'], '只在唱词之间走', '点选歌词后按左右键会跳过空位。上下换段，Ctrl 加上下换声部。按 Esc 可回到对应音符。'],
  [2, ['歌词', '节奏'], '第二段多唱一个字', '展开填词工具栏的「字词设置」，选二等分或前附点，再输入两个汉字。分字节奏只用于这一段，不会拆开音符。'],
  [2, ['歌词', '版面'], '让最后一个字对准音符', '悬停在「字词设置」上选末字对齐。点「一音多字」旁的 ↗ 还能调整分字间距。'],
  [3, ['歌词', '录入'], '进入连线中间填词', '填词时用 Alt 加左右键逐音走。连线设为自动时，内部写上字后，本段就会逐音停留。'],
  [2, ['歌词', '录入'], '在一个数下写多个字', '填词时按住锁定唱位的键，默认是 Tab。可以给同一音写几个字，或输入真正的词内连字符。'],
  [3, ['歌词', '符号'], '决定连音线内哪些音可以放词', '选中连音线，在属性的「歌词导航」切换逐音或只停首音，适合一个连音组内仍要分开唱字的地方。'],
  [2, ['歌词', '录入'], '局部插空或收回歌词位', '在词边界使用插空或前移歌词命令，默认是 Shift+Insert 和适用位置的 Shift+Backspace。后续词会在同一声部移动。'],
  [2, ['歌词', '文件'], '把谱面歌词整理成纯文本', '「编辑 → 节奏与特殊复制 → 复制歌词为纯文本」可以先预览。多行歌词各占一行，适合核对词稿。'],
  [2, ['符号', '版面'], '让线段换长弧或短弧', '选同音线或连音线，在属性里设「自动」「长弧」或「短弧」。音符与端点继续保持关联。'],
  [3, ['符号', '版面'], '移动图形，同时保留音乐锚点', '普通拖动线条端点会换锚点。按 Alt 拖动线身、方柄或支持的记号，只调整呈现位置。'],
  [3, ['符号', '版面'], '只给几枚重叠记号换层', '选中记号，在属性里上移或下移一层。全局优先级可以在「偏好设置 → 记号顺序」另行调整。'],
  [3, ['符号', '版面', '播放'], '让力度记号自行对齐或脱离一组', '同一声部的力度与渐变线在相接或音符相邻时会对齐，隔着休止不对齐。可在相关记号的属性里解除对齐。'],
  [3, ['符号', '播放'], '全谱只让一条重叠的渐变速度线发声', '多声部可以各印 rit.，重叠的速度线只让其中一条影响播放。打开另一条的「影响播放」可切换实际生效的线。'],
  [3, ['符号', '结构', '播放'], '让谱面和弦文字与实际和弦不同', '选和弦代号，在属性填写可识别的「实际和弦」。例如保留用户习惯的谱面拼写，同时记录可识别的音乐内容。'],
  [2, ['符号', '文件'], '把独家技法符号带到另一份谱', '通过符号面板的「符号库」导入 SVG，或把多个自定义符号导出为符号包。谱上已用的自定义图形随工程保存。'],
  [2, ['声部', '录入'], '把同一拍的叠音拆成临时声部', '选中叠音，在「编辑」使用「叠音拆成独立声部」。反向合并时会先核对所选声部的节奏。'],
  [3, ['声部', '节奏', '结构'], '只在某一个音后拆开临时分部段', '点临时分部内的数字，再用「格式 → 在此音后切分临时声部段」。长音拆写时以数字所在拍结束处为准。'],
  [3, ['声部', '结构'], '只删除其中一条临时声部的片段', '选精确范围后用「删除临时声部」或 Shift+Delete。包括临时分部中的主线；剩一条线时会回到单声部显示。'],
  [2, ['声部', '版面'], '只在当前谱行隐藏某声部', '在版面面板切换该声部的本行显示、隐藏或服从全局。双击声部行的非按钮区可跳到声部设置。'],
  [2, ['声部', '版面', '文件'], '分谱独立排版，音乐一起改', '从「文件 → 关联分谱」新建分谱。分谱卡片可关闭后再打开。想让内容也独立时，另存为独立谱。'],
  [3, ['版面', '声部'], '只改一页的间距', '在版面栏选当前页并设页面覆盖，留空的项目仍继承全谱样式。重新分页后可以核对覆盖对应的页码。'],
  [3, ['版面', '结构'], '从指定小节起按编号换行', '「格式 → 换行规则」可指定起点和间隔，并选择按实际小节数或谱面小节号计算。'],
  [2, ['版面', '结构'], '给满意的谱行锁行', '「格式 → 锁定当前谱行或选段」可锁住这段谱的断行。随后仍可只对选区解除锁行。'],
  [2, ['版面', '文件'], '把样式带到下一个工程', '样式窗口可导出 .shupustyle，也可将当前谱面样式设为偏好中的默认。两种方式分别适合分享样式和自己反复使用。'],
  [3, ['版面', '符号', '导出'], '分别控制印不印和占不占位置', '属性中的「可见」与「参与排版」分开。元素可保留作校订，同时选择它对成品与避让的影响。'],
  [1, ['界面', '版面'], '单页、双页和横排', '底部缩放下拉可直接适应单页或双页。选横排后，「适应页面」按页高计算。百分比框也能直接输入数值。'],
  [2, ['播放', '声部', '选区'], '只听所选元素所属的声部', '在播放栏开启「独」，再选涉及的声部。原本混音台的静音、独听和电平设置继续有效。'],
  [2, ['播放', '选区'], '播放中直接跳到这一拍', '播放时点选能对应拍位的谱面元素，播放线会跳到对应位置并继续播放。'],
  [1, ['播放', '界面'], '暂停和回位各有用途', '暂停会保留播到的进度。停止会回到起播位置；非播放时使用回位，则把下次起播位置设到焦点。'],
  [2, ['播放', '结构'], '按实际顺序指定循环小节', '在播放设置填循环起止小节，使用小节在工程里的顺序。谱面小节号有跳号、重号或自定义时，仍按实际顺序填。'],
  [3, ['播放', '声部'], '保持每音音量，或保持叠加总音量', '声部设置右侧的音量图标可切换这两种混音方式。叠音和临时分部同时发声时，这个差别最明显。'],
  [2, ['播放', '文件'], '给声部换 SF2 音色', '在混音台导入 SoundFont 并选择预设。工程保留预设引用；换电脑时可重新导入原音色库。'],
  [2, ['播放', '导出', '声部'], '只输出想练的声部', '导出 MIDI、WAV 或 MP3 时，默认按混音台的音量、音色、静音和独听输出，也可直接选「指定声部」。'],
  [1, ['文件', '声部'], '把 JP-Word 简谱接着编', '用「导入」打开 .jpwabc，按需要选择声部。要把某个分谱送回 JP-Word，在「导出…」里选分谱和 JP-Word 格式。'],
  [2, ['结构', '文件', '播放'], '从导入警告直接定位', '导入 MusicXML 后，可点带位置的提示跳到对应小节。也可用「视图 → 导航与校对」查看反复和跳转。'],
  [1, ['文件'], '另存为和生成副本的区别', '另存为会用新版本替换当前卡片。生成副本会保留原卡片，并切换到旁边新建的副本。'],
  [2, ['文件', '界面'], '在另一台电脑沿用快捷键与偏好', '快捷键和偏好分别可以导出、导入。导入后先检查显示的结果，再点击「应用」。'],
  [1, ['界面', '文件', '导出'], '在手册里定位再带走全文', '手册标题栏可搜索，右侧滚动轨道会标出命中位置。可用大纲跳到章节，也可导出整本 Markdown 或 PDF。'],
  [2, ['节奏', '录入', '音高'], '先铺节奏，后填唱名', '复制节奏后，用 Ctrl+Shift+Space 将它铺到焦点拍位（已有音也可以替代）。方框代表待填音，原休止仍是休止；随后直接输入唱名。'],
  [2, ['节奏', '音高', '录入'], '抹掉音高但保留完整节奏', '选择音符或音符范围，默认 Shift+Backspace 可转为待填音。普通删除则整理成休止；以后还可以继续给待填音填入音高。'],
  [3, ['节奏', '符号'], '复制同音链的节奏', '节奏复制把完整同音链和连续休止分别作为一个位置处理，不会把同一个延续音或同一段静默分成多次填音。'],
  [3, ['录入', '音高', '歌词'], '从同音链中间修改音高', '仅改音高中用 Alt+左右键到同音链内部再改音，前段保留原音高，后段随新音高改变，并按需要用连音线保持原歌词占位。'],
  [2, ['录入', '音高', '声部'], '在叠音中移动录入光标', '在录入模式下用 Alt+上下键切换叠音中单独的数字，或直接点击数字，便可有针对性地编辑该音高。'],
  [2, ['录入', '选区'], '不退出录入也能批量操作', '在音符输入和仅改音高状态用 Shift 点击或方向键扩选，就可以对范围内内容复制、剪切、删除、粘贴或加记号。切换模式会保留选区。'],
  [3, ['选区', '节奏', '声部'], '不同节奏的声部共用时间范围', '用 Shift 上下扩选时，原声部的时间范围不变。与范围有时值交集的其他声部音符可以入选；蓝框仍表示实际拍位范围。'],
  [2, ['选区', '结构'], '一次选到小节线', 'Ctrl+Shift 配合左右键扩选到实际小节边界，适合连同小节内最后的增时线和较短的音符一起选择。'],
  [2, ['选区', '符号', '版面'], '在范围内只改某些记号', '多选后在属性下半区勾选一种或多种元素类型，只显示它们共有的属性。全不选时作用于整体；上方公共属性始终面向全部选中内容。'],
  [3, ['选区', '符号'], '从蓝框之外发起相似选择', '已有选区时，右键另一个记号不会抹去原来的蓝框。选择相似元素时默认限制在当前选区，可用这个记号确定筛选类型。'],
  [2, ['选区', '歌词', '符号'], '只粘贴其中一种内容', '在编辑或谱面右键菜单展开「选择性粘贴」，例如只粘贴歌词、普通记号或线性记号，无需覆盖目标位置原有音高。'],
  [3, ['版面', '选区', '符号'], '只粘贴排版外观', '复制一段谱后，用「选择性粘贴 → 对应元素的外观」将局部排版设置应用到声部、拍位和类型匹配的目标元素。'],
  [3, ['选区', '节奏', '符号'], '交换两个等长乐段', '复制源乐段，选中结构与时值兼容的目标乐段，默认 Ctrl+Shift+X 将目标内容与剪贴板交换。再粘回源位置即可完成互换。'],
  [1, ['界面', '选区', '录入'], '随手打开浮动剪贴板', '默认 Ctrl+Alt+V 打开或关闭「剪贴板」。把它拖到谱面旁，不必关闭就能继续录入、选择与编辑。'],
  [2, ['界面', '选区', '节奏'], '从复制记录反复粘贴', '剪贴板显示最近 16 次复制。先点谱面目标，再单击一条记录选用，或双击立即粘贴。选用节奏记录不会覆盖普通音乐复制的当前内容。'],
  [3, ['符号', '节奏', '版面'], '在没有起音的拍位放力度', '力度记号按拍位锚定，复制后可粘贴到增时线或整小节休止的内部拍位。不需要为力度特地拆出一个发声音符。'],
  [2, ['符号', '版面', '选区'], '看看记号究竟跟着谁', '选中数字、记号或范围，默认按 G 查看锚点和对齐关系，再按一次关闭。圆形端点表示音符锚定、菱形表示拍位锚定、方形表示小节线锚定。'],
  [3, ['版面', '声部', '节奏'], '分清完全对齐和半对齐', 'G 检查线里蓝绿色虚线表示完全对齐，紫色点划线表示半对齐。横向位置调整后也能查看不同声部之间的约束。'],
  [3, ['符号', '版面'], '跨行记号的锚点也能看见', '选中跨谱行的连音线、渐变记号等，打开 G 检查线，双短线表示关系延续到别的谱行。检查线不会进入导出的成品。'],
  [2, ['符号', '版面', '结构'], '给待校订的拍位留一条批注', '从文字面板添加「拍位批注」。音符被替换或删除后，批注仍跟着该拍位，不会像普通音符附属文字那样消失。'],
  [3, ['符号', '结构', '导出'], '把工作批注与印刷内容分开', '在属性中可将拍位批注标为已处理，或设为全谱共用。默认只用于编辑，可在属性中决定是否随谱面输出。'],
  [2, ['符号', '文件'], '把整个技法符号文件夹导入', '在符号库下拉菜单选择「从文件夹导入 SVG…」。先筛选需要的图形、预览和统一属性，再一次保存所选项。'],
  [2, ['符号', '文件'], '批量命名但保留例外', '批量导入选择统一名称加文件名或序号，可以改连接符，如「古筝-轮指」。下方每项仍能单独改名；序号没有前导零。'],
  [2, ['符号', '界面'], '收藏散落在多个面板的常用记号', '右键符号面板的记号或在谱面所选记号的属性里添加收藏。收藏独立成栏，可按 Alt 拖动安排常用记号顺序。'],
  [3, ['符号', '界面', '文件'], '整理自己的符号分区', '展开自定义符号，顶部按钮可切换分区。右键按钮能重命名、合并或删除；若希望保留该区符号，可合并至个人符号。'],
  [3, ['符号', '结构'], '同一个自定义记号放在不同位置', '在自定义符号设置勾选音符、拍位和小节线中多项，单击面板记号时按焦点选择锚点；也可在面板中右键指定某种允许的附着位置。'],
  [3, ['符号', '版面'], '将 SVG 变成自己的线性记号', '将自定义符号设为线性记号，选择起点加虚线、重复图形或拉伸图形。跨声部选择范围后，可在各声部添加相应的线。'],
  [2, ['界面', '录入', '符号'], '为什么命令现在不能执行', '全局命令搜索中置灰的命令会标有「[原因]」，悬停查看适用条件，或用方向键选中后按 Enter。'],
  [2, ['界面', '符号', '文件'], '为符号库管理配专属按键', '在快捷键设置搜索「自定义符号」，可以为导入 SVG、文件夹批量导入、管理及符号包交换自行设置快捷键。'],
  [2, ['结构', '录入', '歌词'], '一次检查尚未填好的位置', '「视图 → 导航与校对」的记谱与歌词分类可以找出待填音、歌词空唱位和无法识别的和弦。点击问题直接到对应的声部与拍位。'],
  [2, ['符号', '文件'], '让导入的技法图形自带使用说明', '单个或批量导入 SVG 时，可以填写用法说明。以后将鼠标移到符号图形查看说明，分享数谱符号包时也能一并传递。'],
  [2, ['导出', '录入', '节奏'], '把未完成的节奏谱也导出', '乐谱中存在待填音时，导出 PDF、PNG 或 SVG 会出现「待填音」选项。可保留方框供他人填写，也可选择按休止符输出。'],
  [1, ['界面','选区','版面'], '一键找回选中的元素', '默认 F 保持当前缩放倍率，将尽可能多的选中元素带入视野。紫白定位角标会轻微外扩并淡出。'],
  [1, ['版面','录入','符号'], '在谱面上直接写说明', '从「文字与图片」添加文本框，落下就能编辑。选中文字后可即时更改字号、粗体、斜体和下划线。'],
  [1, ['版面','文件','符号'], '让图片随工程一起走', '从「文字与图片」插入 PNG 或 JPEG，图片会保存在数谱工程内部。'],
  [2, ['版面','录入','选区'], '从纸面搬到具体拍位', '剪切图片或文本框，选中目标音符后普通粘贴。对象会跟随该拍位，在自动换行后仍能找到。'],
  [2, ['版面','结构'], '把演唱说明单独排一行', '添加「独占一行文本框」并选定小节边界。谱面会为这段文字腾出一行空间。'],
  [2, ['版面','选区','符号'], '让图片从谱面上方移到底下', '从属性使用「上移一层」「下移一层」或直接移到顶层、底层。参与排版与叠放顺序可分别设置。'],
  [2, ['版面','导出','文件'], '只给发送的试唱稿加水印', '在「样式 → 背景与水印」添加文字或图片水印。导出 PDF、PNG、SVG 时可单独切换是否带水印。'],
  [2, ['版面','选区'], '拉宽文本框只重排文字', '选中文本框后，可拖四边或四角安排宽高，文字只重新换行。按住 Shift 拖角，可保持框的比例。'],
  [2, ['版面','声部','选区'], '只给紧挨的一个方向腾空间', '选中对象，在「版面」点所需方向的最小或固定间距。随后在属性填值，或直接拖谱面间距符的端点。'],
  [2, ['版面','声部','选区'], '给谱组留出一段呼吸空间', '选中最上方声部的音符，插入向上的间距符，可控制它与上一个谱组或页顶的距离。把这个符复制到谱组中间的声部，原数值会用于声部间距。'],
  [3, ['版面','声部'], '看懂红色的精确间距', '两端带短线的是精确间距。同一段的多个最小间距取最大值，多个固定间距优先用最早的一条。红色间距符的属性会显示实际值与冲突原因。'],
  [2, ['界面','选区','版面'], '查看跨页的选区', '默认 Shift+F 适应选区，必要时缩小显示倍率；只想滚回焦点而不缩放时用 F。'],
  [2, ['节奏','录入','选区'], '单点附点，直接增加或删除', '直接点击附点，按 . 循环切换到双、三、单附点，Delete 去掉附点。左右导航回到相邻音符数字，不需要目标音符有附点。'],
  [2, ['节奏','选区','录入'], '复制附点而不复制音符', '只选附点复制，粘贴到另一音符，将保留目标的基础时值与音高，仅套用附点数量及其外观。'],
  [3, ['节奏','版面'], '逐层合并和分断减时线', '直接点击某音下方的减时线，默认 Shift+左右合并一层，Ctrl+左右断开一层。不会改动音符实际时值。'],
  [3, ['节奏','版面','符号'], '让一整组减时线一起上下移动', '选减时线后按住 Alt 上下拖动或微调。连续连接组整体移动，数字与实际节奏保持不变。'],
  [3, ['录入','节奏','符号'], '独立修改倚音的附点和减时线', '倚音也有独立的附点和减时线；可在倚音组内逐个导航、调节连接或移动外观。'],
  [2, ['歌词','版面'], '单独整理歌词连词符', '音节间的短横线可以直接选中，按 Alt 移动。选中其左侧歌词时，短横线也会随之变蓝。'],
  [2, ['版面','导出'], '只改某一页的页码', '点击页码，在属性填写本页文字，留空恢复自动编号；可单独修改它的可见性、字体和位置。']
];

interface CommandSearchEntry extends Pick<Shortcut, 'id' | 'name' | 'run' | 'enabled'> {
  scopes?: ShortcutScope[];
  search?: string;
}
type Filters = { depths: Set<Inspiration[0]>; topics: Set<Topic> };
const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id)! as T;

function tokens(query: string) {
  return query.trim().toLowerCase().split(/\s+/).filter(Boolean);
}

function place(popup: HTMLElement, anchor: HTMLElement, alignRight = false) {
  const box = anchor.getBoundingClientRect();
  const width = popup.getBoundingClientRect().width;
  popup.style.left = Math.max(8, Math.min(alignRight ? box.right - width : box.left, innerWidth - width - 8)) + 'px';
  popup.style.top = box.bottom + 6 + 'px';
}

export function mountCommandSearch(entries: CommandSearchEntry[], keys: (id: string) => string[], scope: () => ShortcutScope, focusScore: () => void,
  references: (query:string) => CommandSearchEntry[]) {
  const input = byId<HTMLInputElement>('command-query');
  const popup = byId('command-popup');
  const results = byId('command-results');
  const empty = byId('command-empty');
  const options = new Map<string, CommandSearchEntry>();
  let active = -1;

  function close() {
    popup.hidePopover();
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }
  function run(entry: CommandSearchEntry) {
    if (commandReason(entry, scope())) return;
    close();
    input.value = '';
    focusScore();
    entry.run();
  }
  function select(index: number, reveal = false) {
    const rows = [...results.children] as HTMLElement[];
    active = index;
    rows.forEach((row, i) => {
      row.setAttribute('aria-selected', String(i === index));
      row.classList.remove('command-show-reason');
    });
    if (rows[index]) {
      input.setAttribute('aria-activedescendant', rows[index].id);
      if (reveal) rows[index].scrollIntoView({ block: 'nearest' });
    } else input.removeAttribute('aria-activedescendant');
  }
  function draw() {
    const query = tokens(input.value);
    if (!query.length) { close(); return; }
    const phrase = query.join(' ');
    const activeScope = scope();
    const rows = readSelection(() => entries.map(entry => {
      const bound = keys(entry.id);
      const hint = bound.map(key => keyName(key, entry.id)).join(' / ');
      const name = entry.name.toLowerCase();
      const searchable = [name, entry.search, hint, ...bound, ...bound.map(key => key.replaceAll('+', ' '))].join(' ').toLowerCase();
      return { entry, hint, name, searchable };
    }).filter(item => query.every(term => featureMatch(item.searchable,term)||featureMatch(normalizeSearch(item.searchable),normalizeSearch(term))))
      .map(item => ({ ...item, reason: commandReason(item.entry, activeScope) }))
      .sort((a, b) => Number(!b.reason) - Number(!a.reason) ||
        Number(b.name === phrase) - Number(a.name === phrase) ||
        Number(b.name.startsWith(phrase)) - Number(a.name.startsWith(phrase))));
    for(const entry of references(input.value.trim())) {
      rows.push({entry,hint:'',name:entry.name,searchable:'',reason:''});
    }
    options.clear();
    results.replaceChildren(...rows.map(({ entry, hint, reason }, index) => {
      const available = !reason;
      const row = document.createElement('div');
      row.className = 'command-result';
      if(entry.id.startsWith('learn-'))row.classList.add('command-reference');
      row.id = 'command-option-' + index;
      row.setAttribute('role', 'option');
      row.setAttribute('aria-disabled', String(!available));
      row.dataset.commandId = entry.id;
      options.set(entry.id, entry);
      const name = document.createElement('span');
      name.textContent = entry.name;
      const extra = document.createElement('span');
      const shortcut = document.createElement('kbd');
      shortcut.textContent = hint;
      extra.append(shortcut);
      if (reason) {
        const affordance = document.createElement('small');
        affordance.className = 'command-reason-label';
        affordance.textContent = '[原因]';
        affordance.title = reason;
        const detail = document.createElement('span');
        detail.className = 'command-reason-detail';
        detail.id = row.id + '-reason';
        detail.textContent = reason;
        row.setAttribute('aria-describedby', detail.id);
        extra.append(affordance, detail);
      }
      row.append(name, extra);
      return row;
    }));
    empty.hidden = !!rows.length;
    if (!popup.matches(':popover-open')) popup.showPopover();
    place(popup, input);
    popup.scrollTop = 0;
    input.setAttribute('aria-expanded', 'true');
    select(rows.length ? 0 : -1);
  }
  input.addEventListener('focus', draw);
  input.addEventListener('input', draw);
  input.addEventListener('keydown', event => {
    if (event.isComposing || !popup.matches(':popover-open')) return;
    if (event.key === 'Escape') { event.preventDefault(); close(); focusScore(); return; }
    if (event.key === 'Enter') {
      const row = results.children[active] as HTMLElement | undefined;
      const id = row?.dataset.commandId;
      if (id && row.getAttribute('aria-disabled') === 'true') row.classList.toggle('command-show-reason');
      else if (id) run(options.get(id)!);
      event.preventDefault();
    }
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      const available = [...results.children].map((_, i) => i);
      if (available.length) {
        const next = available.indexOf(active) + (event.key === 'ArrowUp' ? -1 : 1);
        select(available[(next + available.length) % available.length], true);
      }
      event.preventDefault();
    }
  });
  results.addEventListener('pointerdown', event => {
    if (event.target instanceof Element && event.target.closest('.command-result')) event.preventDefault();
  });
  results.addEventListener('click', event => {
    const row = (event.target as Element).closest<HTMLElement>('.command-result');
    if (!row?.dataset.commandId) return;
    event.stopPropagation();
    if (row.getAttribute('aria-disabled') === 'true') {
      select([...results.children].indexOf(row));
      row.classList.add('command-show-reason');
      return;
    }
    run(options.get(row.dataset.commandId)!);
  });
  document.addEventListener('pointerdown', event => {
    if (event.target !== input && !popup.contains(event.target as Node)) close();
  }, true);
  document.addEventListener('focusin', event => {
    if (event.target !== input && !popup.contains(event.target as Node)) close();
  });
  window.addEventListener('resize', () => {
    if (popup.matches(':popover-open')) place(popup, input);
  });
}

function matches([depth, categories, title, detail]: Inspiration, filters: Filters, words: string[]) {
  const searchable = [title, detail, ...categories, '深度 ' + depth, depths[depth - 1]].join(' ').toLowerCase();
  return (!filters.depths.size || filters.depths.has(depth)) &&
    (!filters.topics.size || categories.some(topic => filters.topics.has(topic))) &&
    words.every(word => featureMatch(searchable, word));
}
function inspirationLabel([depth, categories]: Inspiration) {
  return ['深度 ' + depth + ' · ' + depths[depth - 1], categories.join('、')];
}
function writeInspiration(host: HTMLElement, [, , title, detail]: Inspiration) {
  const heading = document.createElement('strong');
  heading.textContent = title;
  const text = document.createElement('p');
  text.textContent = detail;
  host.replaceChildren(heading, text);
}

export function mountInspirations() {
  const random = byId<HTMLButtonElement>('inspiration-random');
  const options = byId('inspiration-options');
  const popup = byId('inspiration-popup');
  const tip = byId('inspiration-tip');
  const preview = byId('inspiration-preview');
  const controls = popup.querySelector<HTMLElement>('.inspiration-controls')!;
  const browser = byId<HTMLDialogElement>('inspiration-browser');
  const query = byId<HTMLInputElement>('inspiration-query');
  const rows = byId('inspiration-rows');
  const count = byId('inspiration-count');
  const filtered = byId<HTMLButtonElement>('inspiration-filtered');
  const filters: Filters = { depths: new Set(), topics: new Set() };
  const unfiltered: Filters = { depths: new Set(), topics: new Set() };
  const widgets: HTMLInputElement[] = [];
  let last: Inspiration | undefined;

  function draw() {
    const found = inspirations.filter(item => matches(item, filters, tokens(query.value)));
    rows.replaceChildren(...found.map(item => {
      const row = document.createElement('tr');
      writeInspiration(row.insertCell(), item);
      const cell = row.insertCell();
      const [depth, categories] = inspirationLabel(item);
      cell.textContent = depth;
      const tags = document.createElement('small');
      tags.textContent = categories;
      cell.append(tags);
      return row;
    }));
    count.textContent = found.length ? `${found.length} / ${inspirations.length} 条灵感` : '没有符合搜索与筛选条件的灵感。';
    filtered.disabled = !inspirations.some(item => matches(item, filters, []));
  }
  function addGroup<T extends string | number>(host: HTMLElement, title: string, set: Set<T>, choices: [T, string][]) {
    const group = document.createElement('fieldset');
    const legend = document.createElement('legend');
    legend.textContent = title;
    const choicesRow = document.createElement('div');
    choicesRow.className = 'inspiration-filter-choices';
    group.append(legend, choicesRow);
    for (const [value, caption] of choices) {
      const label = document.createElement('label');
      const control = document.createElement('input');
      control.type = 'checkbox';
      control.dataset.group = title;
      control.value = String(value);
      control.onchange = () => {
        if (control.checked) set.add(value);
        else set.delete(value);
        for (const peer of widgets) if (peer.dataset.group === title && peer.value === control.value) peer.checked = control.checked;
        draw();
      };
      widgets.push(control);
      label.append(control, caption);
      choicesRow.append(label);
    }
    host.append(group);
  }
  for (const host of [byId('inspiration-quick-filters'), byId('inspiration-browser-filters')]) {
    addGroup(host, '深度', filters.depths, depths.map((name, i) => [(i + 1) as Inspiration[0], (i + 1) + ' ' + name]));
    addGroup(host, '类别', filters.topics, topics.map(topic => [topic, topic]));
  }
  const seen=new Set<Inspiration>();
  function showCard(host: HTMLElement, criteria: Filters) {
    const pool = inspirations.filter(item => matches(item, criteria, []));
    if(pool.every(item=>seen.has(item)))for(const item of pool)seen.delete(item);
    const fresh=pool.filter(item=>!seen.has(item));
    const choices=fresh.length>1?fresh.filter(item=>item!==last):fresh;
    if (!choices.length) return;
    const item = last = choices[Math.floor(Math.random() * choices.length)];
    seen.add(item);
    const [depth, categories] = item;
    writeInspiration(host, item);
    const heading = document.createElement('small');
    heading.textContent = ['灵感', depths[depth - 1], categories.join('/')].join(' · ');
    host.prepend(heading);
    return true;
  }
  function placeFilters() {
    const anchor = options.getBoundingClientRect();
    const width = popup.getBoundingClientRect().width;
    const left = anchor.right - controls.getBoundingClientRect().width;
    popup.style.left = Math.max(8, Math.min(left, innerWidth - width - 8)) + 'px';
    popup.style.top = anchor.bottom + 6 + 'px';
  }
  random.addEventListener('pointerdown', event => { if (event.button === 0) event.preventDefault(); });
  random.onclick = () => {
    popup.hidePopover();
    if (!showCard(tip, unfiltered)) return;
    if (!tip.matches(':popover-open')) tip.showPopover();
    place(tip, random);
  };
  filtered.onclick = () => {
    if (!showCard(preview, filters)) return;
    preview.hidden = false;
    placeFilters();
  };
  byId('inspiration-all').onclick = () => {
    popup.hidePopover();
    query.value = '';
    draw();
    browser.show();
    query.focus();
  };
  byId('inspiration-close').onclick = () => browser.close();
  query.oninput = () => {
    rows.closest('.inspiration-list')?.scrollTo(0, 0);
    draw();
  };
  document.addEventListener('pointerdown', event => {
    if (!tip.contains(event.target as Node)) tip.hidePopover();
  }, true);
  // Programmatic clicks and keyboard activation don't send a pointer event.
  document.addEventListener('click', event => {
    if (!random.contains(event.target as Node) && !tip.contains(event.target as Node)) tip.hidePopover();
  }, true);
  popup.addEventListener('toggle', () => {
    if (popup.matches(':popover-open')) placeFilters();
    else preview.hidden = true;
  });
  for (const control of [random, options, popup]) control.addEventListener('keydown', event => {
    if (event.key === 'Escape' && popup.matches(':popover-open')) {
      event.preventDefault();
      popup.hidePopover();
      options.focus();
    }
    event.stopPropagation();
  });
  window.addEventListener('resize', () => {
    if (popup.matches(':popover-open')) placeFilters();
    if (tip.matches(':popover-open')) place(tip, random);
  });
  draw();
  return {
    count(term:string) {
      const words=tokens(term);
      return inspirations.filter(item=>matches(item,unfiltered,words)).length;
    },
    search(term:string) {
      filters.depths.clear();filters.topics.clear();
      for(const control of widgets)control.checked=false;
      popup.hidePopover();
      query.value=term;
      draw();
      browser.show();
      rows.closest('.inspiration-list')?.scrollTo(0,0);
      query.focus();
    }
  };
}
