export const getTagStyle = (color: string) => ({
  backgroundColor: color,
  color: `contrast-color(${color})`,
});
