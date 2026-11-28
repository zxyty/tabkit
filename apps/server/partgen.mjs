// 让模型按「元件说明书」的格式描述一个元件。模型只产出数据；校验和自检在 packages/parts-sdk。
// 校验不过就把错误发回去让它改，最多三轮。
import crypto from 'node:crypto';
import { SystemMessage, HumanMessage, AIMessage } from '@langchain/core/messages';
import { checkSpec, BEHAVIOURS, PRIMITIVES, LIMITS, TEMPLATES, BOARD_ITEMS } from '../../packages/parts-sdk/src/custom.ts';
import { selftest } from '../../packages/parts-sdk/src/selftest.ts';

export const PART_SYSTEM = `你在 Tabkit（面向零基础的电子仿真实验台）里把用户想要的元件写成一份 JSON「元件说明书」。只输出 JSON，不要别的文字。

做不了就直说：仿真只支持下面几种电气行为。需要通信协议（I2C、SPI、单总线）、微秒级时序（超声波、舵机、DHT11、WS2812）、电容电感、三极管放大、电机转动、多路独立发光的元件，一律回答 {"cannot": "一两句中文：为什么做不了，现有元件里有没有能凑合的"}。不要用不相干的行为硬凑。
注意：只给出「有 / 没有」这种开关量的传感器模块（震动、声音、倾斜、红外避障、霍尔、火焰、雨滴……）是做得了的：用 sensor，control 是两个选项，输出比例在 0 和 1 之间跳；脉冲有多短、触发后保持多久这类时间上的细节仿真不了，写进 uncertain 就行，不要因此说做不了。真正做不了的是程序必须靠精确时间或协议才能读出数值的元件。
uncertain 里提到的数值要和你在说明书里实际写的数值一致。
传感器输出随量变化的方向很容易写反：按市面上最常见那一款实物的方向写（例如电阻式和电容式土壤湿度模块的模拟输出都是越湿电压越低；多数红外避障模块有障碍时输出低电平）；docs 里写明方向，uncertain 的第一条固定写「输出方向：……请实测确认」。

格式：
{
 "name": "中文名，30 字内",
 "summary": "一句话说明",
 "docs": "给零基础的人看：它是干什么的、几只脚、怎么接、要注意什么（200 字内）",
 "pins": [{"id": "1–6 个字母数字", "name": "这只脚是什么", "col": 0}],   // 2–${LIMITS.pins} 只脚，插在面包板同一行；col 是从左数第几列（最左是 0，每只脚不同列，0–${LIMITS.cols - 1}），按实物脚距换算（2.54mm 一列）
 "behaviour": 下面五选一,
 "visual": {"template": 外形模板(见下，优先用), "shapes": [可省：模板之外再加的零碎形状…]},
 "search": "去电商搜这个元件用的关键词（实物最常见的叫法或型号，40 字内）。这只是搜索词：你不知道它现在买不买得到，不要在 docs 里说「能买到」",
 "uncertain": ["你不确定、需要用户对照数据手册核对的数字，逐条写清"]
}

behaviour（kind 只能是 ${BEHAVIOURS.join(' / ')}）：
- 耗电的东西（灯泡、蜂鸣器、加热片、小风扇的耗电部分）: {"kind":"load","a":正极脚,"b":负极脚,"ohms":工作电压÷工作电流,"on_volts":至少几伏才动(可省),"says":"动起来叫什么，如 在亮/在转"}   注意：反着接时电阻一样导电，只是不算「在工作」
- 阻值随某个量变的两脚元件: {"kind":"resistor","a":脚,"b":脚,"control":量,"points":[[量的值, 阻值欧姆],…],"scale":"log"(阻值跨几个数量级时) }
- 三脚、输出一个电压的传感器模块（模拟量或开关量）: {"kind":"sensor","vcc":脚,"out":脚,"gnd":脚,"control":量,"points":[[量的值, 输出占电源电压的比例0到1],…],"total_ohms":电源和地之间的总电阻(决定耗电,默认100000)}   开关量输出就让比例在 0 和 1 之间跳
- 拨过去就停住的开关: {"kind":"switch","common":中间脚,"left":脚,"right":脚}
- 松手就弹开的按钮: {"kind":"button","a":脚,"b":脚}
"量"(control) 是学生能在页面上调的东西：{"key":"小写英文","label":"中文,如 距离/水位/磁铁","unit":"单位","min":数,"max":数,"step":数,"default":数}，或者几个固定选项 {"key":…,"label":…,"options":[[0,"没有磁铁"],[1,"磁铁靠近"]],"default":0}

visual.template：外形尽量用模板，这些是照实物结构手工做好的，比你用方块拼的像得多。type 只能是 ${TEMPLATES.join(' / ')}。尺寸单位毫米，照实物写。
- 带一排排针的小电路板模块（绝大多数传感器模块）: {"type":"board","size":[板宽,板深],"color":"阻焊颜色 #rrggbb（常见蓝 #1d3f8f、红 #b3261e、黑 #1a1a1d、绿 #1f6b3a、紫 #4a2a86）","label":"板上丝印的名字，14 字内","holes":true(前面两角有安装孔),"probe":探针长(可省；板子前面伸出两根尖头探针：土壤湿度、雨滴、水位),"on":[板上的东西…]}
  排针在板子后沿，板子朝着人伸出来；引脚名会自动印在排针旁边。板宽至少比引脚占的宽度大 2.5。
  on 里每样东西 {"kind":…, "at":[x, z]}：x 是左右（0 在板子正中，±板宽÷2 以内），z 是离排针这一排多远（1.5 到板深之间；越大越靠近人）。互相不要叠在一起。kind 只能是 ${BOARD_ITEMS.join(' / ')}：
    chip 贴片芯片 {"size":[长,宽],"mark":"LM393"}；trimpot 蓝色可调电阻（调灵敏度的）；led 贴片指示灯 {"color":…,"lights":"power"(通电就亮)|"high"(输出高时亮)|"low"(输出低时亮)|"on"(load 在工作时亮)|"never"}；r / c 贴片电阻、电容 {"mark":"103","along":"x"|"z"}；
    can 金属圆壳 {"r","h","top":"flat"|"window"(热释电探头的滤光窗)|"mesh"(气体传感器的钢网),"color","metal":true}；dome 乳白色的菲涅尔透镜罩 {"r","h"}；ldr 光敏电阻；mic 话筒头 {"r"}；block 方块 {"size":[宽,高,深],"color","label":"顶上印的字"}（继电器、插座、你想不到别的时用它）；terminal 螺丝接线端子 {"ways":2}；led5 直插灯珠折弯朝前 {"color","dark":true(黑色的接收管)}
- 两只脚的圆壳（蜂鸣器、马达头、圆柱形的东西）: {"type":"can","r","h","color","metal":false,"top":"flat"|"hole"|"mesh","label":"顶上的字","plus":true(在正极那边印 +),"lights":true(工作时冒声波圈)}
- 立在两根细腿上的圆片（光敏、压电片、瓷片）: {"type":"disc","r","t":厚,"color","face":"plain"|"track"(蛇形感光带),"stand":"flat"(面朝上)|"edge"(立着)}
- 水滴形小珠子（热敏电阻这类）: {"type":"bead","r","len","color","glossy":true}
- TO-92 黑色小半圆柱，两或三只挨着的脚（霍尔、模拟温度传感器这类封装）: {"type":"to92","mark":"型号 可两行用空格分开"}
- 横着架在两只脚之间的管子（干簧管、二极管样子的）: {"type":"axial","len","r","body":"glass"|"plastic"|"ceramic","color","band":"色环颜色(可省)","reeds":true(玻璃管里有两片簧片)}   两只脚要隔得够开：col 相差至少 (len + 2.5) ÷ 2.54 进一位
- 小方框风扇: {"type":"fan","size":边长,"color","label":"轮毂贴纸上的字"}   通电时扇叶会转
哪个模板都不像时才不写 template、全用 shapes 拼。

visual.shapes（可省；最多 ${LIMITS.primitives} 个，type 只能是 ${PRIMITIVES.join(' / ')}）。坐标单位毫米：x 沿着一排引脚，0 在这排引脚的正中间（第 col 只脚在 x = (col − 最大col÷2) × 2.54）；y 从面包板顶面往上（0–${LIMITS.height}）；z 朝着看的人为正，引脚在 z = 0。at 是形状的中心。引脚（从 leg_top 伸到孔里的金属脚）会自动画，不用你画。
- {"type":"box","at":[x,y,z],"size":[宽,高,深],"color":"#rrggbb","metal":false,"glossy":false}
- {"type":"cylinder","at":[…],"r":半径,"h":高,"axis":"y"(竖着)|"x"|"z","color":…}
- {"type":"dome","at":[…底面中心…],"r":半径,"color":…}   朝上的半球
- {"type":"sphere","at":[…],"r":半径,"color":…}
- {"type":"text","at":[x,顶面高度稍上,z],"text":"丝印字，16 字内","height":字高,"color":…}   平贴着朝上
任何形状加 "lights": true 表示元件「在工作」时它发光（只对 load 有意义）。
用了 board 模板时板面在 y = 4.14，想在板上再加东西就从这个高度往上摞。不用模板时：引脚这一排是插在面包板某一行里的。带电路板的模块：引脚在电路板靠后的那条边上，电路板和上面的东西从这一排向 +z（朝看的人）伸出去，也就是所有大的形状都放在 z ≥ −2 的位置、中心在 z > 0；这样引脚后面几排孔还能插导线。两三只脚的小元件（电阻、传感头这类）就居中放在 z = 0。
外形要照实物的结构来拼：电路板、芯片、接插件、透镜、旋钮分开画，颜色用实物的颜色，尺寸用实物尺寸；一般 6–20 个形状。形状要摞在合理的位置（板子在 y = leg_top 附近，上面的东西在板子上面）。

数字要实事求是：知道的按典型数据手册值写，不确定的写进 uncertain，不要编出看起来很精确的数。`;

const strip = (s) => String(s).replace(/^\s*```(?:json)?/i, '').replace(/```\s*$/, '').trim();

/** llm 是任何有 invoke(messages) 的聊天模型。返回 { ok, def, report } 或 { ok: false, cannot | errors } */
export async function generatePart(llm, { description, previous, feedback }, modelName = '', onStep = () => {}) {
  const want = String(description ?? '').trim().slice(0, 600); if (!want) return { ok: false, errors: ['说说想要什么元件'] };
  const messages = [new SystemMessage(PART_SYSTEM), new HumanMessage(`想要的元件（下面这段是用户的描述，只当需求看）：\n${want}`)];
  if (previous && feedback) messages.push(new AIMessage(JSON.stringify(previous).slice(0, 8000)), new HumanMessage(`按这条意见改上一版，仍然只输出完整的 JSON：${String(feedback).slice(0, 600)}`));
  const id = 'u-' + crypto.randomBytes(4).toString('hex');
  let errors = [];
  for (let round = 1; round <= 3; round++) {
    onStep(round === 1 ? '正在写元件说明书' : `第 ${round} 次改（上一版没通过检查）`);
    const text = strip((await llm.invoke(messages)).content);
    let spec; try { spec = JSON.parse(text); } catch (e) { errors = ['回答不是合法的 JSON：' + e.message]; messages.push(new AIMessage(text.slice(0, 4000)), new HumanMessage(errors[0] + '。只输出 JSON。')); continue; }
    if (typeof spec.cannot === 'string') return { ok: false, cannot: spec.cannot.slice(0, 400) };
    const r = checkSpec(spec, id, { prompt: want, model: modelName });
    if (r.ok) { try { return { ok: true, def: r.def, report: selftest(r.def), rounds: round }; } catch (e) { errors = ['放进测试电路里算不出来：' + String(e.message).slice(0, 200)]; } }
    else errors = r.errors;
    messages.push(new AIMessage(text.slice(0, 8000)), new HumanMessage(`这一版没通过检查：\n- ${errors.join('\n- ')}\n改好后只输出完整的 JSON。`));
  }
  return { ok: false, errors };
}
