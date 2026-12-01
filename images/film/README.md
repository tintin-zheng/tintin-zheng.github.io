# 胶片暗盒素材

> 修改网站交互前先完整阅读 [胶片组件技术栈与维护基线](../../docs/film-roll.md)。本文件主要记录素材来源与照片维护，不替代交互规范。

使用内置 imagegen，参照用户提供的产品照片生成。素材已接入摄影板块下方的像素木质胶卷展示柜：点击格子后先缓缓打开本格玻璃门，再让暗盒移至柜外、自动关门，停稳后再次点击暗盒才向右展开胶片。可同时取出多卷，按取出顺序排在柜下，各自保留展开状态与浏览位置。每卷都有自己的“放回展示柜”，只收好这一卷，重新开本格门、归还后再关门，其他卷继续留在柜下。长胶片可横向滚动查看，手机上可以左右滑动。柜体按用户实物参考完全使用 HTML / CSS 绘制；四款暗盒继续使用独立 PNG。新增胶卷时，同一个木柜自动增加层数和隔板，奇数卷保留一个空格。

- `kodak-5219-pixel.png`：参考蓝灰色 / 米白色 CRYSTAL 500T 5219 分装暗盒，并非经典黄色 Kodak VISION3 包装。
- `kodak-gold-200-pixel.png`：参考黄色标签、黑色竖排 Kodak / 200 的 Gold 200 暗盒。紫红色属于纸盒，不属于暗盒，因此未加入。
- `kodak-colorplus-200-pixel.png`：柯达易拍 200（ColorPlus 200），按用户产品照片保留黄色标签、左侧深色 200 / 36 EXP. 标识、右侧细条纹及白色描边 200。
- `kodak-ultramax-400-pixel.png`：柯达全能 400（UltraMax 400），按用户产品照片保留黄色标签、右侧黑色 Kodak、中央黑色 400 和左侧深色 400 / 36 EXP. 标识。

四张均为 1024 × 1536 RGBA PNG，统一直立近正面视角，透明背景。标签小字在较小显示尺寸下会损失细节；网页建议使用 `image-rendering: pixelated`，避免二次平滑。

暗盒造型以 Gold 200 为统一模板：5219 通过内置 imagegen 编辑 Gold 200 的标签得到，保持相同的筒身比例、卷轴、顶盖、底盖和画布位置。后续新胶卷应沿用此模板，仅替换纸标签，避免单独重新生成轮廓。

本次编辑提示词要点：以 Gold 200 为编辑目标、旧 5219 仅作标签参考；保留 1024 × 1536 画布及暗盒轮廓、大小、位置、黑色塑料部件，唯一变更为蓝灰／米白纸标签，包含“5219”、五条分隔线及“CRYSTAL 500T”；保留透明背景与像素风格。

## 添加胶片照片

将照片放入 `images/film/photos/`（自行创建目录），在 `js/main.js` 中对应胶卷的 `FILM_ROLLS` → `photos` 数组里添加：

```js
photos: [
  { src: 'images/film/photos/5219-01.jpg', alt: '照片描述' },
  { src: 'images/film/photos/5219-02.jpg', alt: '照片描述' }
]
```

空数组显示三张空胶片帧及待入册提示。加入照片后自动替换为空间顺序一致的作品帧。中英文切换会保留柜外多卷及顺序和各卷的展开状态；减少动态效果模式直接完成存取和展开。以后新增型号会自动增加收纳格。

5219 当前收录原始编号 2、41、44、49、51、54、55、65、67，网页副本位于 `images/film/photos/5219/`，最长边为 1600 像素。原图不作修改。增加这一卷的照片时，将副本保存为六位编号文件名（例如 `000068.jpg`），再在 `js/main.js` 中 5219 的编号数组里加入 `68` 即可。胶片帧会显示原始编号。

Gold 200 当前收录原始编号 03、04、11、13、17、19、22、25、27、33、35、36，网页副本位于 `images/film/photos/gold-200/`，同样按六位编号命名（例如 `000036.jpg`），并维护 `FILM_ROLLS` 中对应编号数组。编号数组的顺序就是网页顺序，动画不需要随照片数量手动调整。

2026-12-01 新增易拍 200 与全能 400，目前 `photos: []`，沿用三张未曝光占位帧和现有统一交互。收到照片后分别存入 `photos/colorplus-200/`、`photos/ultramax-400/`，再更新对应照片数组；产品参考照片不作为摄影作品发布。

## 生成提示词规格

共同提示词：Create ONE production-ready pixel-art sprite on a genuinely transparent background for a personal photography website. Reference photographs are identity references only; reproduce the cylindrical film cartridge, not the packaging box or phone UI. Upright near-front view, subtly visible elliptical black top rim, hollow protruding spindle and black bottom rim. Approximately 96×144 logical pixel grid enlarged with nearest-neighbor square blocks, crisp stepped silhouette, limited palette. Full object centered with transparent margins. No film tongue yet, ground, shadow, background, watermark or decoration. Match scale, orientation and pixel density between the two cartridges.

5219 提示词：Preserve muted dusty teal / slate blue upper label, large ivory horizontal “5219”, warm ivory lower label, five fine blue-gray / ivory horizontal separator stripes and restrained ochre “CRYSTAL 500T”. Faithfully match the reference cartridge on the right of the first photograph.

Gold 200 提示词：Preserve golden yellow cylindrical label, bold vertical black “Kodak” on the right and large rotated “200” in the middle, small “35mm color print film” and “36 exp”. No magenta on the cartridge. Faithfully match the upright cartridge at bottom right of the second photograph.

2026-12-01 两款新增素材使用内置 imagegen 编辑。共同提示词：Image 1 is the Gold 200 sprite edit target and mandatory geometry template; image 2 is the user-supplied product photograph for label identity only. Change only the paper label; preserve the exact 1024×1536 portrait canvas, cartridge silhouette, scale, position, black plastic rims, hollow spindle, perspective and pixel density. Genuine transparent RGBA background, no glow, floor, shadow, reflection, box or film tongue.

ColorPlus 200 标签提示词：Warm yellow label; dark chocolate left panel with cream rotated “200” and “36 EXP.”; fine black pinstripes at right, large white outlined sideways “200”, black sideways “35mm Film for Color Prints” and DXn mark. Do not carry over the large black Kodak branding from Gold 200.

UltraMax 400 标签提示词：Golden yellow label; bold black sideways “Kodak” at right, large black rotated “400” in center, “35mm color print film” at left-center; narrow dark left band with yellow “400 36 EXP.” and small DXn mark. Match the user's product label, retaining the Gold 200 sprite geometry.


## 可扩展展示柜

柜体没有 PNG 或预先绘制好的整柜图。`renderFilmRolls()` 根据 `FILM_ROLLS` 数量生成两列仓位；`css/style.css` 的 `.film-storage__cabinet`、正视木框、独立玻璃小门和格仓负责拟物像素效果；柜体右侧没有整柜合页或斜侧板。木纹为 CSS 硬边渐变与遮罩，柜体随 Grid 的行数自然增高。新增第5、9、17卷时仍是同一个连续柜体，不复制小柜子；暗盒存取和胶片展开交互共用同一套实现。
