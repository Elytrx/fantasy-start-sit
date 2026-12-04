import report from '../../../lib/generated/backtest.json';
export async function GET(){return Response.json(report,{headers:{'Cache-Control':'public, max-age=3600'}});}
