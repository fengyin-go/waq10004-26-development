import type { DomainApi } from '@/data/types'
import * as plot from './plot'
import * as quadrat from './quadrat'
import * as soil from './soil'
import * as watersample from './watersample'
import * as airquality from './airquality'
import * as wildlife from './wildlife'
import * as phenology from './phenology'
import * as canopy from './canopy'
import * as litter from './litter'
import * as root from './root'
import * as insect from './insect'
import * as bird from './bird'
import * as amphibian from './amphibian'
import * as habitat from './habitat'
import * as disturbance from './disturbance'
import * as restoration from './restoration'
import * as carbon from './carbon'
import * as summary from './summary'

const DOMAINS = {
  plot,
  quadrat,
  soil,
  watersample,
  airquality,
  wildlife,
  phenology,
  canopy,
  litter,
  root,
  insect,
  bird,
  amphibian,
  habitat,
  disturbance,
  restoration,
  carbon,
  summary,
} satisfies Record<string, DomainApi>

export function domainFor(key: string): DomainApi {
  const domain = DOMAINS[key as keyof typeof DOMAINS] as DomainApi | undefined
  if (!domain) throw new Error(`没有登记名为 ${key} 的本地领域模块`)
  return domain
}
