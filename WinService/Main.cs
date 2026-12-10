using System;
using System.Collections.Generic;
using System.Configuration;
using System.Data;
using System.Data.SqlClient;
using System.Globalization;
using System.Linq;
using System.Net.Http;
using Newtonsoft.Json;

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

        /// <summary>
        /// Obtiene de Banxico el tipo de cambio FIX (serie SF43718, dato oportuno)
        /// y lo guarda con GDLRealTruck.dbo.SP_Services (@kind = 1).
        /// Es static y síncrono porque ScheduleService lo llama como Main.getTC().
        /// Los errores no se atrapan aquí: los registra RunJob en ScheduleService.
        /// </summary>
        public static void getTC()
        {
            getTCAsync().GetAwaiter().GetResult();
        }

        private static async System.Threading.Tasks.Task getTCAsync()
        {
            string token = ConfigurationManager.AppSettings["BanxicoToken"];
            if (string.IsNullOrWhiteSpace(token))
                throw new InvalidOperationException("Falta BanxicoToken en appSettings del App.config");

            const string url = "https://www.banxico.org.mx/SieAPIRest/service/v1/series/SF43718/datos/oportuno";

            string json;
            using (var request = new HttpRequestMessage(HttpMethod.Get, url))
            {
                // El token va en la petición y no en DefaultRequestHeaders,
                // porque el HttpClient se comparte con las llamadas a Domo
                request.Headers.Add("Bmx-Token", token);

                using (HttpResponseMessage response = await SharedHttp.Client.SendAsync(request).ConfigureAwait(false))
                {
                    json = await response.Content.ReadAsStringAsync().ConfigureAwait(false);
                    if (!response.IsSuccessStatusCode)
                        throw new InvalidOperationException("Banxico: HTTP " + (int)response.StatusCode + " " + json);
                }
            }

            TipoCambioResponse result = JsonConvert.DeserializeObject<TipoCambioResponse>(json);
            DatoBanxico registro = result?.bmx?.series?.FirstOrDefault()?.datos?.FirstOrDefault();
            if (registro == null)
                throw new InvalidOperationException("Banxico no devolvió datos: " + json);

            decimal valor;
            if (!decimal.TryParse(registro.dato, NumberStyles.Number, CultureInfo.InvariantCulture, out valor))
                throw new InvalidOperationException("Banxico devolvió un dato no numérico: '" + registro.dato + "' (fecha " + registro.fecha + ")");

            DateTime fecha = DateTime.Today;

            string ssp = ConfigurationManager.ConnectionStrings["cadenaconexion1"].ConnectionString;
            using (var con = new SqlConnection(ssp))
            using (var cmd = new SqlCommand("GDLRealTruck.dbo.SP_Services", con))
            {
                cmd.CommandType = CommandType.StoredProcedure;
                cmd.Parameters.Add("@kind", SqlDbType.Int).Value = 1;
                cmd.Parameters.Add("@valor", SqlDbType.Float).Value = (double)valor;
                cmd.Parameters.Add("@Fecha", SqlDbType.Date).Value = fecha;
                con.Open();
                cmd.ExecuteNonQuery();
            }

            Log.Info("Tipo de cambio guardado: " + valor.ToString(CultureInfo.InvariantCulture) +
                     " (Banxico fecha " + registro.fecha + ", guardado con fecha " + fecha.ToString("yyyy-MM-dd") + ")");
        }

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

    // Respuesta de Banxico: { "bmx": { "series": [ { "idSerie", "titulo", "datos": [ { "fecha", "dato" } ] } ] } }
    public class TipoCambioResponse
    {
        public BmxBanxico bmx { get; set; }
    }

    public class BmxBanxico
    {
        public List<SerieBanxico> series { get; set; }
    }

    public class SerieBanxico
    {
        public string idSerie { get; set; }
        public string titulo { get; set; }
        public List<DatoBanxico> datos { get; set; }
    }

    public class DatoBanxico
    {
        public string fecha { get; set; }
        public string dato { get; set; }
    }
}
