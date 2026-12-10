using System;
using System.Linq;

namespace WinService
{
    class Main
    {
        /// <summary>
        /// Descarga de Domo las órdenes de venta facturadas AYER para cada dataset
        /// de appsettings.json e inserta el resultado en SQL Server.
        /// </summary>
        public static void getSalesOrderLastDay()
        {
            AppSettings settings = AppSettings.Load();
            DateTime fecha = DateTime.Today.AddDays(-1);

            if (!settings.Datasets.Any())
            {
                Log.Info("No hay datasets configurados en appsettings.json");
                return;
            }

            // Un dataset que falla no detiene a los demás
            foreach (DatasetConfig ds in settings.Datasets)
                ProcessDataset(settings, ds, fecha);
        }

        public static void getTC() { }

        private static void ProcessDataset(AppSettings settings, DatasetConfig ds, DateTime fecha)
        {
            DateTime startDate = DateTime.Now;
            int inserted = 0;
            var sql = new SqlService(settings.SqlConnectionString);

            try
            {
                Log.Info("Procesando dataset " + ds.Name + " (fecha factura " + fecha.ToString("yyyy-MM-dd") + ")");

                if (!ds.UseQuery)
                    throw new NotSupportedException("Solo está implementado UseQuery = true");

                int? priority = null;
                if (string.Equals(ds.Table, "Data.ShipmentInTransit", StringComparison.OrdinalIgnoreCase))
                    priority = sql.GetNextPriority(ds.Table);

                var domo = new DomoService(new TokenService(settings.Domo));
                string query = DomoQueries.Build(ds, fecha);

                inserted = domo
                    .QueryDatasetAsync(ds.DatasetId, query, dt => sql.BulkInsert(dt, ds.Table, priority))
                    .GetAwaiter().GetResult();

                sql.LogExecution(ds.Name, startDate, DateTime.Now, inserted, "SUCCESS", null);
                Log.Info("Proceso completado: " + ds.Name + ", " + inserted + " registros insertados");
            }
            catch (Exception ex)
            {
                Log.Error("Error procesando dataset " + ds.Name, ex);
                try
                {
                    sql.LogExecution(ds.Name, startDate, DateTime.Now, inserted, "ERROR", ex.Message);
                }
                catch (Exception logEx)
                {
                    Log.Error("No se pudo escribir en Data.SyncLog", logEx);
                }
            }
        }
    }
}
