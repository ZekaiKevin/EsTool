/** 读一个文件的文字：.gz 先解压（看开头两个字节，不看扩展名） */
export const readFileText = async (f: File): Promise<string> => {
  const head = new Uint8Array(await f.slice(0, 2).arrayBuffer());
  const gz = head[0] === 0x1f && head[1] === 0x8b;
  if (!gz) return f.text();
  if (typeof DecompressionStream === 'undefined') throw new Error('此浏览器无法解压 .gz 文件');
  const stream = f.stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).text();
};
