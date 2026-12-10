using System;
using System.Globalization;

namespace WinService
{
    /// <summary>
    /// SQL que se manda a Domo por dataset (copiado de tu worker).
    /// La fecha ya no va fija: se calcula como "ayer".
    /// No lleva LIMIT: DomoService lo agrega para paginar.
    /// </summary>
    internal static class DomoQueries
    {
        public const string JdeSalesOrder90 = "9da1e136-d720-4bb0-8085-bedd3c0e83d6";
        public const string JdeSalesOrder92 = "78b63adf-2695-4c17-a422-0ecdb256e939";

        private const string ShipmentColumns =
            "`base`.`SO_REFERENCE` AS SO_REFERENCE, `base`.`SO_ADDRESS_PARENT` AS SO_ADDRESS_PARENT, `base`.`CUST_NAME` AS CUST_NAME, " +
            "`base`.`SO_ORDER_DOCUMENT` AS SO_ORDER_DOCUMENT, `base`.`SO_DOCUMENT_INVOICE_TYPE` AS SO_DOCUMENT_INVOICE_TYPE, " +
            "`base`.`SO_DOCUMENT_INVOICE_NUMBER` AS SO_DOCUMENT_INVOICE_NUMBER, `base`.`SO_QUANTITY_ORDERED` AS SO_QUANTITY_ORDERED, " +
            "`base`.`SO_ITEM_NUMBER_SECOND` AS SO_ITEM_NUMBER_SECOND, `base`.`SO_DESCRIPTION_LINE_1` AS SO_DESCRIPTION_LINE_1, " +
            "`base`.`SO_AMOUNT_FOREIGN_PRICE_UNIT` AS SO_AMOUNT_FOREIGN_PRICE_UNIT, `base`.`SO_AMOUNT_FOREIGN_EXTENDED_PRICE` AS SO_AMOUNT_FOREIGN_EXTENDED_PRICE, " +
            "`base`.`SO_DESCRIPTION_LINE_2` AS SO_DESCRIPTION_LINE_2, `base`.`SO_SRP1` AS SO_SRP1, `base`.`SO_DATE_INVOICE` AS SO_DATE_INVOICE, " +
            "'' AS SO_TAXABLE, `base`.`ITEM_BRANCH_PLANT` AS ITEM_BRANCH_PLANT, `base`.`SO_ORDER_DOCUMENT_TYPE` AS SO_ORDER_DOCUMENT_TYPE, " +
            "`base`.`SO_DATE_ORDER` AS SO_DATE_ORDER, `base`.`SO_ADDRESS_SHIP_TO` AS SO_ADDRESS_SHIP_TO, `base`.`SO_LOT_SERIAL` AS SO_LOT_SERIAL, " +
            "`base`.`SO_STATUS_NEXT` AS SO_STATUS_NEXT, `base`.`SO_ORDER_LINE` AS SO_ORDER_LINE, `base`.`SO_SRP2` AS SO_SRP2, " +
            "`base`.`SO_SRP3` AS SO_SRP3, `base`.`SO_SRP4` AS SO_SRP4, `base`.`SO_SRP5` AS SO_SRP5, " +
            "`base`.`SO_QUANTITY_SHIPPED` AS SO_QUANTITY_SHIPPED, `base`.`SO_QUANTITY_BACKORDERED` AS SO_QUANTITY_BACKORDERED, " +
            "`base`.`SO_QUANTITY_CANCELED` AS SO_QUANTITY_CANCELED, `base`.`SO_REFERENCE_1` AS CUST_ADDRESS_NUMBER, " +
            "`base`.`SO_AMOUNT_UNIT_COST` AS SO_AMOUNT_UNIT_COST, `base`.`SO_DATE_REQUESTED` AS SO_DATE_REQUESTED, " +
            "`base`.`SO_DATE_PROMISED_DELIVERY` AS SO_DATE_PROMISED_DELIVERY, `base`.`SO_DATE_CANCEL` AS SO_DATE_CANCEL, " +
            "`base`.`SO_DATE_ORIGINAL_PROMISE_DELIVERY` AS SO_DATE_ORIGINAL_PROMISE_DELIVERY, `base`.`SO_PICK_SLIP_NUMBER` AS SO_PICK_SLIP_NUMBER, " +
            "`base`.`SO_LOCATION` AS SO_LOCATION, `base`.`SO_FREIGHT_CODE` AS SO_FREIGHT_CODE, `base`.`SO_MODE_OF_TRANSPORT` AS SO_MODE_OF_TRANSPORT, " +
            "`base`.`SO_TRANSACTION_ORIGINATOR` AS SO_TRANSACTION_ORIGINATOR, `base`.`SO_DATE_PRICE_EFFECTIVE` AS SO_DATE_PRICE_EFFECTIVE, " +
            "`base`.`ITEM_ABC_CODE_SALES` AS ITEM_ABC_CODE_SALES, `base`.`ITEM_SRP7` AS ITEM_SRP7, `base`.`SO_STATUS_LAST` AS SO_STATUS_LAST, " +
            "`base`.`SO_ZONE_NUMBER` AS SO_ZONE_NUMBER, `base`.`SO_RELATED_ORDER_NUMBER` AS SO_RELATED_ORDER_NUMBER, " +
            "`base`.`SO_CURRENCY_CODE_FROM` AS SO_CURRENCY_CODE_FROM";

        private const string Customers = "('104306','104400','104294','101445','104312','104440','104500','15000','104415')";

        public static string Build(DatasetConfig ds, DateTime invoiceDate)
        {
            string fecha = invoiceDate.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
            string from = " FROM `" + ds.DatasetId + "` AS base ";

            switch (ds.DatasetId)
            {
                case JdeSalesOrder90:
                    return "SELECT " + ShipmentColumns + from +
                           "WHERE `SO_ORDER_DOCUMENT_TYPE` IN ('SI','XO','SK','ST') " +
                           "AND `ITEM_BRANCH_PLANT` NOT IN ('5101','CALGDL','QLCWH','5130','5140') " +
                           "AND `SO_DOCUMENT_INVOICE_TYPE` <> 'RI' " +
                           "AND `SO_DATE_INVOICE` = '" + fecha + "' " +
                           "AND `SHIP_TO_NAME` NOT LIKE '%GUANAJUATO%' " +
                           "AND IFNULL(`SO_ZONE_NUMBER`, '') != 'FIE' " +
                           "AND `SO_ADDRESS_PARENT` IN " + Customers;

                case JdeSalesOrder92:
                    return "SELECT " + ShipmentColumns + from +
                           "WHERE `SO_ORDER_DOCUMENT_TYPE` = 'SO' " +
                           "AND `SO_DOCUMENT_INVOICE_TYPE` = 'RI' " +
                           "AND `SO_DATE_INVOICE` = '" + fecha + "' " +
                           "AND `SHIP_TO_NAME` NOT LIKE '%GUANAJUATO%' " +
                           "AND IFNULL(`SO_ZONE_NUMBER`, '') != 'FIE' " +
                           "AND `SO_ADDRESS_PARENT` IN " + Customers;

                default:
                    return "SELECT *" + from;
            }
        }
    }
}
