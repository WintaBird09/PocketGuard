// Metro bundles image files into numeric asset references.
declare module '*.png' {
  const source: number;
  export default source;
}
