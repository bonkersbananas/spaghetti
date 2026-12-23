/** Test fixtures read as text (Vite's ?raw). */
declare module "*.html?raw" {
  const html: string;
  export default html;
}
declare module "*.json?raw" {
  const text: string;
  export default text;
}
declare module "*.sql?raw" {
  const sql: string;
  export default sql;
}
