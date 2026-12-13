import assert from 'node:assert/strict'
import {it} from 'node:test'
import {diagramText, poster} from '../src/renderer/views/diagram.ts'

// Geometry recorder for tests without a DOM. Check that labels fit even when
// each character takes a full em and the image has a long caption.
function render(text) {
  const boxes = [], labels = [], arrows = []
  const ctx = {
    measureText(s) { return {width: Array.from(s).length * Number(this.font.match(/(\d+)px/)[1])} },
    fillText(s,x,y) {
      const w = this.measureText(s).width
      const left = x - (this.textAlign === 'center' ? w / 2 : this.textAlign === 'right' ? w : 0)
      assert.ok(left >= 0 && left + w <= canvas.width, s)
      assert.ok(y > 0 && y < canvas.height, s)
      labels.push(s)
    },
    fillRect(x,y,w,h) { boxes.push([x,y,w,h]) },
    strokeRect() {}, beginPath() {}, moveTo() {}, lineTo() {},
    fill() { arrows.push(true) }
  }
  const canvas = {getContext: () => ctx, toDataURL: type => type}
  const prior = globalThis.document
  try {
    globalThis.document = {createElement: () => canvas}
    assert.equal(poster(text),'image/png')
    assert.equal(canvas.width,1600)
    return {boxes,labels,arrows}
  } finally {
    if (prior === undefined) delete globalThis.document
    else globalThis.document = prior
  }
}

it('新流程按顺序单独成图，旧路径仍保留两组原始步骤',()=>{
  const flow = '流程|写作步骤\n收集原题|按场景归类\n核实资料|区分原文与摘要\n撰写文章|回应读者'
  assert.equal(render(flow).arrows.length,2)
  assert.equal(diagramText(flow).split('\n')[0],'写作步骤')
  const legacy='旧稿｜两种方案\n@对照用途\n#第一组\n甲|一\n乙|二\n#第二组\n丙|三\n丁|四'
  assert.equal(render(legacy).arrows.length,2)
  assert.match(diagramText(legacy),/第一组\n甲 · 一[\s\S]*第二组\n丙 · 三/)
})

it('对照表和标注独立排版，较长中英文可以换行且无裁剪',()=>{
  const long='BrandCiteLab'.repeat(6)
  const table='对照|两种方式\n对象|甲|乙\n适用|'+long+'|本地团队\n交付|趋势图|报告'
  const matrix=render(table)
  assert.equal(matrix.arrows.length,0)
  assert.ok(matrix.labels.join('').includes(long))
  const notes='标注｜选择依据\n**第一项**｜对照不同项目\n第二项｜'+long+'\n!资料来源 公开演示'
  assert.ok(render(notes).labels.join('').includes(long))
  assert.doesNotMatch(diagramText(notes),/[*#@!｜|]/)
})

it('有来源的同单位数值按比例绘制，百分数不按最大样本归一化',()=>{
  const text='条形|样本占比\n甲|20%\n乙|40%\n!本次调查'
  const {boxes}=render(text)
  const bars=boxes.filter(b=>b[3]===34)
  assert.equal(bars.length,4)
  assert.equal(bars[1][2]/bars[0][2],0.2)
  assert.equal(bars[3][2]/bars[2][2],0.4)
})

it('无来源、单位不统一或数据不合理时保留文字，不画数量条',()=>{
  for(const body of ['甲|1条\n乙|2条','甲|1条\n乙|2次\n!记录','甲|0条\n乙|0条\n!记录','甲|未知\n乙|2条\n!记录']){
    const pic=render('条形|两组数量\n'+body)
    assert.equal(pic.boxes.some(box=>box[3]===34),false)
    assert.ok(pic.labels.includes('甲')&&pic.labels.includes('乙'))
  }
})

it('不为残缺图解或无效表格创建图片',()=>{
  for(const invalid of ['','标注|','只有题名','对照|标题\n甲|乙\n1|2\n3|4']){
    assert.equal(diagramText(invalid),'')
    assert.equal(poster(invalid),'')
  }
})
