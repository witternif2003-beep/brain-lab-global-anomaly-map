/**
 * Per-sector recruiting playbook used by opportunity briefs: the NAICS subsectors to target, what a site selector in that sector
 * typically compares, and official public datasets to pull those comparisons from. Every URL returned HTTP 200 on 2026-12-01.
 * Public data only; nothing here uses or infers any company's non-public information.
 */
export interface Dataset { name: string; url: string }
export interface Playbook { subsectors: string[]; compare: string[]; datasets: Dataset[] }

const D = {
  oews: { name: 'BLS Occupational Employment & Wage Statistics (pay by occupation and state)', url: 'https://www.bls.gov/oes/' },
  cbp: { name: 'Census County Business Patterns (establishments and payroll by county and NAICS)', url: 'https://www.census.gov/programs-surveys/cbp.html' },
  bfs: { name: 'Census Business Formation Statistics', url: 'https://www.census.gov/econ/bfs/' },
  gdp: { name: 'BEA GDP by state and industry', url: 'https://www.bea.gov/data/gdp/gdp-state' },
  elec: { name: 'EIA state electricity profiles (retail price by sector)', url: 'https://www.eia.gov/electricity/state/' },
  gas: { name: 'EIA natural gas prices by state', url: 'https://www.eia.gov/dnav/ng/ng_pri_sum_dcu_nus_m.htm' },
  energy: { name: 'EIA state energy profiles', url: 'https://www.eia.gov/state/' },
  trade: { name: 'Census exports and imports by state', url: 'https://www.census.gov/foreign-trade/statistics/state/' },
  cfs: { name: 'Census Commodity Flow Survey (freight by origin state and mode)', url: 'https://www.census.gov/programs-surveys/cfs.html' },
  asm: { name: 'Census Annual Survey of Manufactures', url: 'https://www.census.gov/programs-surveys/asm.html' },
  nass: { name: 'USDA NASS Quick Stats', url: 'https://quickstats.nass.usda.gov/' },
  agcensus: { name: 'USDA Census of Agriculture', url: 'https://www.nass.usda.gov/AgCensus/' },
  usgs: { name: 'USGS state minerals statistics', url: 'https://www.usgs.gov/centers/national-minerals-information-center/state-minerals-statistics-and-information' },
  bps: { name: 'Census Building Permits Survey', url: 'https://www.census.gov/construction/bps/' },
  appr: { name: 'Apprenticeship.gov registered-apprenticeship data', url: 'https://www.apprenticeship.gov/data-and-statistics' },
  retail: { name: 'Census Monthly State Retail Sales', url: 'https://www.census.gov/retail/state_retail_sales.html' },
  fdic: { name: 'FDIC State Profiles (bank conditions by state)', url: 'https://www.fdic.gov/analysis/state-profiles' },
  hpi: { name: 'FHFA House Price Index', url: 'https://www.fhfa.gov/data/hpi' },
  fmr: { name: 'HUD Fair Market Rents', url: 'https://www.huduser.gov/portal/datasets/fmr.html' },
  ipeds: { name: 'NCES IPEDS (college completions by program)', url: 'https://nces.ed.gov/ipeds/' },
  herd: { name: 'NSF Higher Education R&D Survey', url: 'https://ncses.nsf.gov/surveys/higher-education-research-development/' },
  edgar: { name: 'SEC EDGAR filings search (headquarters, properties, segments)', url: 'https://www.sec.gov/edgar/search/' },
  patents: { name: 'USPTO PatentsView (published patents by assignee location)', url: 'https://patentsview.org/' },
  hrsa: { name: 'HRSA Health Professional Shortage Areas', url: 'https://data.hrsa.gov/topics/health-workforce/shortage-areas' },
  nhe: { name: 'CMS health spending by state of residence', url: 'https://www.cms.gov/data-research/statistics-trends-and-reports/national-health-expenditure-data/state-residence' },
  tourism: { name: 'BEA travel & tourism satellite account', url: 'https://www.bea.gov/data/special-topics/travel-and-tourism' },
  outdoor: { name: 'BEA outdoor recreation satellite account', url: 'https://www.bea.gov/data/special-topics/outdoor-recreation' },
  spending: { name: 'USAspending (federal contracts and grants by state)', url: 'https://www.usaspending.gov/' },
  govfin: { name: 'Census state & local government finances', url: 'https://www.census.gov/programs-surveys/gov-finances.html' },
  warn: { name: 'Georgia WARN notices (TCSG)', url: 'https://www.tcsg.edu/warn-public-view/' },
} satisfies Record<string, Dataset>;

/** Keyed by SECTORS id, plus 'total' for all-industry metrics (unemployment, participation, total nonfarm). NAICS 2022 codes. */
export const PLAYBOOKS: Record<string, Playbook> = {
  total: { subsectors: ['employers of every industry planning new sites or expansions'], compare: ['labour-force size and availability', 'pay by occupation', 'business formation'], datasets: [D.oews, D.cbp, D.bfs, D.gdp] },
  agriculture: { subsectors: ['111 Crop production', '112 Animal production & aquaculture', '113 Forestry & logging', '115 Support activities for agriculture & forestry'], compare: ['farm output and land in production', 'export volumes for farm goods', 'processing capacity nearby'], datasets: [D.nass, D.agcensus, D.trade] },
  mining: { subsectors: ['211 Oil & gas extraction', '212 Mining (except oil & gas)', '213 Support activities for mining'], compare: ['mineral production value', 'industrial energy prices'], datasets: [D.usgs, D.energy, D.gas] },
  utilities: { subsectors: ['2211 Electric power generation, transmission & distribution', '2212 Natural gas distribution', '2213 Water, sewage & other systems'], compare: ['industrial electricity price', 'natural gas price', 'generation mix'], datasets: [D.elec, D.gas, D.energy] },
  construction: { subsectors: ['236 Construction of buildings', '237 Heavy & civil engineering construction', '238 Specialty trade contractors'], compare: ['permit volumes', 'apprenticeship pipeline in the trades', 'trade pay by occupation'], datasets: [D.bps, D.appr, D.oews] },
  manufacturing: { subsectors: ['311 Food', '325 Chemical', '326 Plastics & rubber', '332 Fabricated metal', '333 Machinery', '334 Computer & electronic products', '335 Electrical equipment (incl. batteries)', '336 Transportation equipment'], compare: ['industrial electricity and gas prices', 'production-worker pay by occupation', 'export reach', 'value added per worker'], datasets: [D.asm, D.elec, D.gas, D.oews, D.trade, D.patents] },
  wholesale: { subsectors: ['423 Durable-goods merchant wholesalers', '424 Nondurable-goods merchant wholesalers', '425 Wholesale trade agents & brokers'], compare: ['freight flows by mode', 'distribution-centre labour pay', 'export reach'], datasets: [D.cfs, D.trade, D.oews] },
  retail: { subsectors: ['441 Motor vehicle & parts dealers', '444 Building material & garden', '445 Food & beverage retailers', '455 General merchandise retailers', '456 Health & personal care retailers'], compare: ['retail sales growth', 'store counts by county', 'new business applications'], datasets: [D.retail, D.cbp, D.bfs] },
  transportation: { subsectors: ['481 Air transportation', '482 Rail transportation', '484 Truck transportation', '488 Support activities for transportation', '492 Couriers & messengers', '493 Warehousing & storage'], compare: ['freight tonnage by mode', 'warehouse and driver pay', 'export and import volumes'], datasets: [D.cfs, D.trade, D.oews] },
  information: { subsectors: ['512 Motion picture & sound recording', '513 Publishing (incl. software)', '517 Telecommunications', '518 Computing infrastructure, data processing & hosting'], compare: ['electricity price for data centres', 'software and IT pay', 'graduates in computing programmes'], datasets: [D.elec, D.oews, D.ipeds, D.patents] },
  finance: { subsectors: ['522 Credit intermediation (banks, lenders)', '523 Securities & investments', '524 Insurance carriers & agencies'], compare: ['bank conditions', 'finance and insurance pay by occupation', 'sector share of state GDP'], datasets: [D.fdic, D.oews, D.gdp] },
  realestate: { subsectors: ['531 Real estate', '532 Rental & leasing services', '533 Lessors of intangible assets'], compare: ['house-price growth', 'rents', 'permit volumes'], datasets: [D.hpi, D.fmr, D.bps] },
  professional: { subsectors: ['5413 Architectural & engineering', '5415 Computer systems design', '5416 Management & technical consulting', '5417 Scientific research & development'], compare: ['pay for engineers, developers and scientists', 'graduates by programme', 'university R&D spending', 'patenting'], datasets: [D.oews, D.ipeds, D.herd, D.patents] },
  management: { subsectors: ['551 Management of companies & enterprises (headquarters)'], compare: ['where filers list their headquarters', 'executive and professional pay', 'airport and talent access'], datasets: [D.edgar, D.oews, D.gdp] },
  admin: { subsectors: ['5613 Employment services', '5614 Business support (call & shared-service centres)', '5616 Investigation & security', '5617 Services to buildings', '562 Waste management & remediation'], compare: ['pay for customer-service and clerical roles', 'office rents proxied by local rents', 'establishment counts'], datasets: [D.oews, D.fmr, D.cbp] },
  education: { subsectors: ['6111 Private elementary & secondary schools', '6113 Colleges & universities', '6114-6115 Business, technical & trade schools'], compare: ['completions by programme', 'university R&D', 'apprenticeships'], datasets: [D.ipeds, D.herd, D.appr] },
  healthcare: { subsectors: ['621 Ambulatory care', '622 Hospitals', '623 Nursing & residential care', '624 Social assistance'], compare: ['shortage areas', 'health spending per resident', 'nursing and clinical graduates', 'clinician pay'], datasets: [D.hrsa, D.nhe, D.ipeds, D.oews] },
  arts: { subsectors: ['711 Performing arts & spectator sports', '712 Museums, historical sites & parks', '713 Amusement, gambling & recreation'], compare: ['visitor spending', 'outdoor-recreation output'], datasets: [D.tourism, D.outdoor, D.cbp] },
  food: { subsectors: ['721 Accommodation', '722 Food services & drinking places'], compare: ['visitor spending', 'establishment counts', 'food-service pay'], datasets: [D.tourism, D.cbp, D.oews] },
  other: { subsectors: ['811 Repair & maintenance', '812 Personal & laundry services', '813 Religious, civic & professional organisations'], compare: ['establishment counts', 'new business applications'], datasets: [D.cbp, D.bfs] },
  government: { subsectors: ['Federal civilian agencies and contractors', 'State government', 'Local government'], compare: ['federal contract and grant dollars', 'state and local spending'], datasets: [D.spending, D.govfin] },
};

export const GEORGIA_SOURCES: Dataset[] = [D.edgar, D.warn];
