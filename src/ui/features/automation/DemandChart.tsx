import { WINDOW_DAYS, type DemandDay } from '@shared/target'
import s from './Adaptation.module.css'

export function DemandChart({ rows }: { rows: DemandDay[] }) {
  const peak = Math.max(1, ...rows.map(row => row.demandQuantity))
  const sold = rows.reduce((sum, row) => sum + row.soldQuantity, 0)
  const shortage = rows.reduce((sum, row) => sum + row.shortageQuantity, 0)
  return <figure className={s.chart}>
    <figcaption>{rows.length === WINDOW_DAYS ? 'Спрос за пять дней, шт.' : 'Спрос по дням, шт.'}</figcaption>
    {rows.length ? <>
      <div className={s.plot}>
        {rows.map(row => <div key={row.day} role="img"
          aria-label={'День ' + row.day + '. Продано ' + row.soldQuantity + ', не хватило ' +
            row.shortageQuantity + ', спрос ' + row.demandQuantity + ' шт.'}>
          <div className={s.column}>
            <b>{row.demandQuantity}</b>
            <i className={s.shortage} style={{ height: row.shortageQuantity / peak * 100 + '%' }} />
            <i className={s.sold} style={{ height: row.soldQuantity / peak * 100 + '%' }} />
          </div>
          <span>День {row.day}</span>
        </div>)}
      </div>
      <div className={s.legend}>
        <span><i className={s.sold} />Продано <b>{sold}</b></span>
        <span><i className={s.shortage} />Не хватило <b>{shortage}</b></span>
      </div>
      <p>Спрос складывается из продаж и нехватки при подходящей цене. Отказы по цене не учитываются.</p>
    </> : <p>Здесь появятся продажи и нехватка после первого полного обычного дня магазина.</p>}
    <small><b>Новые дни влияют сильнее.</b> День без спроса учитывается с нулём. Дни восстановления пропускаются.</small>
  </figure>
}
