using System;
using System.Data;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text;
using System.Threading.Tasks;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace WinService
{
    /// <summary>
    /// Un solo HttpClient para todo el servicio (Domo y Banxico) (crear uno por petición agota sockets).
    /// En .NET Framework hay que activar TLS 1.2 a mano o api.domo.com rechaza la conexión.
    /// </summary>
    internal static class SharedHttp
    {
        public static readonly HttpClient Client;

        static SharedHttp()
        {
            ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12;
            Client = new HttpClient { Timeout = TimeSpan.FromMinutes(180) };
        }
    }

    public class DomoService
    {
        private const int PageSize = 50000;
        private readonly TokenService _tokenService;

        public DomoService(TokenService tokenService)
        {
            _tokenService = tokenService;
        }

        /// <summary>
        /// Ejecuta el SQL contra el dataset en bloques de 50,000 (LIMIT offset,limit)
        /// y entrega cada bloque como DataTable a onChunk. Devuelve el total de filas.
        /// </summary>
        public async Task<int> QueryDatasetAsync(string datasetId, string sql, Action<DataTable> onChunk)
        {
            string token = await _tokenService.GetTokenAsync().ConfigureAwait(false);
            string url = "https://api.domo.com/v1/datasets/query/execute/" + datasetId;

            int offset = 0;
            int total = 0;

            while (true)
            {
                string pagedSql = sql + " LIMIT " + offset + "," + PageSize;
                string json = JsonConvert.SerializeObject(new { sql = pagedSql });

                string body;
                using (var request = new HttpRequestMessage(HttpMethod.Post, url))
                {
                    request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
                    request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
                    request.Content = new StringContent(json, Encoding.UTF8, "application/json");

                    using (HttpResponseMessage response = await SharedHttp.Client.SendAsync(request).ConfigureAwait(false))
                    {
                        body = await response.Content.ReadAsStringAsync().ConfigureAwait(false);
                        if (!response.IsSuccessStatusCode)
                            throw new InvalidOperationException("Domo query " + datasetId + ": HTTP " + (int)response.StatusCode + " " + body);
                    }
                }

                int rowCount;
                using (DataTable dt = ToDataTable(body, out rowCount))
                {
                    if (rowCount == 0)
                        break;

                    onChunk(dt);
                }

                total += rowCount;
                Log.Info("Domo " + datasetId + ": bloque offset " + offset + " con " + rowCount + " filas");

                if (rowCount < PageSize)
                    break;

                offset += PageSize;
            }

            return total;
        }

        /// <summary>
        /// Convierte la respuesta { columns: [...], rows: [[...]] } a DataTable de strings,
        /// igual que tu worker. Las fechas se dejan como vienen ("2026-12-09") y los números
        /// se escriben con cultura invariante para que SqlBulkCopy los convierta igual en
        /// cualquier servidor.
        /// </summary>
        private static DataTable ToDataTable(string body, out int rowCount)
        {
            JObject obj;
            using (var reader = new JsonTextReader(new StringReader(body)) { DateParseHandling = DateParseHandling.None })
            {
                obj = JObject.Load(reader);
            }

            var dt = new DataTable();
            rowCount = 0;

            JArray columns = obj["columns"] as JArray;
            JArray rows = obj["rows"] as JArray;
            if (columns == null || rows == null || rows.Count == 0)
                return dt;

            foreach (JToken col in columns)
            {
                string name = col.ToString();
                if (!dt.Columns.Contains(name))
                    dt.Columns.Add(name, typeof(string));
            }

            foreach (JToken token in rows)
            {
                JArray row = (JArray)token;
                DataRow dr = dt.NewRow();

                for (int i = 0; i < dt.Columns.Count && i < row.Count; i++)
                {
                    JValue value = row[i] as JValue;
                    dr[i] = (value == null || value.Type == JTokenType.Null)
                        ? (object)DBNull.Value
                        : Convert.ToString(value.Value, CultureInfo.InvariantCulture);
                }

                dt.Rows.Add(dr);
            }

            rowCount = dt.Rows.Count;
            return dt;
        }
    }
}
