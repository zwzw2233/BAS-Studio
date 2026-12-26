// 用基础图形测试父子关系、延迟显示和无效缓动。每个图形都在父级结束时消失。
const paths = [0, 500, 0, 400, 400, 400, 400].map((delay, index) => {
  const name = 'p' + (index + 1);
  const size = 12 - index;
  const show = delay ? `set ${name} {} ${delay}ms then set ${name} { alpha = 1 } 0s then ` : '';
  return `def path ${name} {
    parent = "p" d = "M0 0 H10 V10 H0 Z" viewBox = "0 0 10 10"
    width = ${size}% height = ${size}% alpha = ${delay ? 0 : 1}
  }
  ${show}set ${name} {} ${800 - delay}ms`;
});

export const delayedPaths = `def text a { content = "A" fontSize = 4% }
set a { x = 20% } 2s, "invalid"
def text p { content = "" x = 30% y = 35% }
set p {} 800ms
${paths.join('\n')}`;

// 三个标签在相同位置出现。改变层级的顺序与定义顺序不同。
export const labels = `def text label() {
  content = "ABC" x = 50% y = 50% anchorX = 0.5 anchorY = 0.5
  fontSize = 6% alpha = 0
}
${[3, 6, 2].map((z, i) => {
  const name = 'label' + i;
  return `let ${name} = label()
set ${name} { zIndex = ${z} } 1s then set ${name} { alpha = 1 } 0s then set ${name} {} 5s`;
}).join('\n')}`;
