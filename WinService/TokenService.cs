using System;
using System.Collections.Generic;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;

namespace WinService
{
    /// <summary>Obtiene el access token de Domo (client credentials).</summary>
    public class TokenService
    {
        private readonly DomoSettings _domo;

        public TokenService(DomoSettings domo)
        {
            _domo = domo;
        }

        public async Task<string> GetTokenAsync()
        {
            var values = new Dictionary<string, string>
            {
                { "grant_type", "client_credentials" },
                { "scope", "data" }
            };

            using (var request = new HttpRequestMessage(HttpMethod.Post, "https://api.domo.com/oauth/token"))
            {
                request.Content = new FormUrlEncodedContent(values);

                string auth = Convert.ToBase64String(Encoding.UTF8.GetBytes(_domo.ClientId + ":" + _domo.ClientSecret));
                request.Headers.Authorization = new AuthenticationHeaderValue("Basic", auth);

                using (HttpResponseMessage response = await SharedHttp.Client.SendAsync(request).ConfigureAwait(false))
                {
                    string body = await response.Content.ReadAsStringAsync().ConfigureAwait(false);
                    if (!response.IsSuccessStatusCode)
                        throw new InvalidOperationException("Domo token: HTTP " + (int)response.StatusCode + " " + body);

                    string token = (string)JObject.Parse(body)["access_token"];
                    if (string.IsNullOrEmpty(token))
                        throw new InvalidOperationException("Domo no devolvió access_token");

                    return token;
                }
            }
        }
    }
}
