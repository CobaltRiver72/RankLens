from html.parser import HTMLParser
from html import unescape
from collections import Counter
from pathlib import Path
import re,json,sys
class Report(HTMLParser):
 def __init__(self):super().__init__();self.stack=[];self.blocks=[];self.buf='';self.skip=0;self.section='';self.rows=[];self.row=[];self.cell='';self.incell=False;self.rank=False
 def handle_starttag(self,t,attrs):
  a=dict(attrs);self.stack.append((t,a));
  if t in ['head','style','script'] or a.get('id') in ['glossary','note'] or a.get('data-report-scope')=='ceoNote' or 'ceo-note' in a.get('class',''):self.skip+=1
  if t=='section':self.section=a.get('id','custom');self.rank=self.section=='rank-sec'
  if t in ['p','li','h2','h3','td','th','div','span']:self.flush()
  if t=='tr':self.row=[]
  if t in ['td','th']:self.incell=True;self.cell=''
 def handle_endtag(self,t):
  if t in ['p','li','h2','h3','td','th','div','span']:self.flush()
  if t in ['td','th'] and self.incell:self.row.append(self.cell.strip());self.incell=False
  if t=='tr' and self.rank and self.row:self.rows.append(self.row)
  pos=next((i for i in range(len(self.stack)-1,-1,-1) if self.stack[i][0]==t),None)
  if pos is not None:
   for tag,a in self.stack[pos:]:
    if tag in ['head','style','script'] or a.get('id') in ['glossary','note'] or a.get('data-report-scope')=='ceoNote' or 'ceo-note' in a.get('class',''):self.skip=max(0,self.skip-1)
   self.stack=self.stack[:pos]
 def handle_data(self,s):
  if not self.skip:self.buf+=s
  if self.incell:self.cell+=s
 def flush(self):
  s=re.sub(r'\s+',' ',self.buf).strip();self.buf=''
  if s:self.blocks.append((self.section,s))
def audit(p):
 h=Report();h.feed(p.read_text());h.flush();sentences=[];sectionSentences=[]
 for sec,b in h.blocks:
  for s in re.split(r'(?<=[.!?])\s+',b):
   if len(s)>=25 and re.search(r'[a-zA-Z][.!?]$',s):sentences.append(s);sectionSentences.append((sec,s))
 counts=Counter(sentences);dupes=[{'sentence':s,'count':n} for s,n in counts.items() if n>2]
 txt=' '.join(s for _,s in h.blocks)
 return {'file':p.name,'repeated':dupes,'sectionRepeated':[{'section':sec,'sentence':s,'count':n} for (sec,s),n in Counter(sectionSentences).items() if n>1],'method':re.findall(r'\bmeasured\b|best measured search|saved service searches|\bUTC\b|\b\d{4}-\d{2}-\d{2}\b',txt,re.I),'subjectless':len(re.findall(r'Too early to tell\. We are checking this every month\.',txt,re.I)),'keepBuilding':len(re.findall('keep building this up',txt,re.I)),'duplicateRanks':[s for s,n in Counter(row[0].lower() for row in h.rows[1:]).items() if n>1]}
phase=sys.argv[1] if len(sys.argv)>1 else 'local';folder=Path('client-data/report-wording-1c');out=[audit(p) for p in sorted(folder.glob('*-'+phase+'.html'))];(folder/('audit-'+phase+'.json')).write_text(json.dumps(out,indent=2));print(json.dumps({'reports':len(out),'repeats':sum(len(x['repeated']) for x in out),'sectionRepeats':sum(len(x['sectionRepeated']) for x in out),'method':sum(len(x['method']) for x in out),'subjectless':sum(x['subjectless'] for x in out),'keepBuilding':sum(x['keepBuilding'] for x in out),'duplicateRankRows':sum(len(x['duplicateRanks']) for x in out)},indent=2));print(json.dumps([x for x in out if any([x['repeated'],x['sectionRepeated'],x['method'],x['subjectless'],x['keepBuilding'],x['duplicateRanks']])][:8],indent=2)[:10000])
