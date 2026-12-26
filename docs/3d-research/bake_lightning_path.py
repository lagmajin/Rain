"""Generate the deterministic discharge used by the rain scene."""
import json
from pathlib import Path
from lightning_attachment import simulate

if __name__=='__main__':
    result=simulate(seed=31)
    if not result['connected']:
        raise SystemExit('No ground connection')
    path=Path(__file__).with_name('lightning-path.js')
    path.write_text('const lightningPath='+json.dumps(result,separators=(',',':'))+';\n',encoding='utf8')
    print(len(result['edges']),result['residual_max'])
